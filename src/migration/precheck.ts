// 責務: 移行の前の確認（設計 §6.5）。legacy を読むだけ。blocking が 1 件でもあれば止めて依頼者に聞く。info は報告だけ
import { sql } from "drizzle-orm";

import type { Db } from "@/platform/db/client";

export type PrecheckItem = { name: string; count: number };
export type PrecheckReport = { blocking: PrecheckItem[]; info: PrecheckItem[] };

// 最新のリビジョン（論理行ごとに is_latest）
const LATEST_PURCHASE_LINES = `legacy.purchase_lines l JOIN legacy.purchase_document_revisions r ON r.id = l.revision_id AND r.is_latest`;
const LATEST_SALES_LINES = `legacy.sales_lines l JOIN legacy.sales_document_revisions r ON r.id = l.revision_id AND r.is_latest`;
const LATEST_UNITS = `legacy.settlement_units u JOIN legacy.settlement_unit_revisions r ON r.unit_id = u.id AND r.is_latest`;

/** 論理行ごとに is_latest がちょうど 1 件でない行の数 */
const latestNotOne = (parent: string, revisions: string, fk: string) =>
  `SELECT count(*) FROM legacy.${parent} p
   WHERE (SELECT count(*) FROM legacy.${revisions} r WHERE r.${fk} = p.id AND r.is_latest) <> 1`;

/** is_latest が 1 件だが、リビジョン番号の最大でない論理行の数（新で保存すると version + 1 が既存の版とぶつかる） */
const latestNotMax = (parent: string, revisions: string, fk: string) =>
  `SELECT count(*) FROM legacy.${parent} p WHERE (
     SELECT count(*) FILTER (WHERE r.is_latest) = 1
        AND max(r.revision_number) FILTER (WHERE r.is_latest) <> max(r.revision_number)
     FROM legacy.${revisions} r WHERE r.${fk} = p.id)`;

/** 最新のリビジョンの中で sort_order が重なる行の数（新は unique(親, line_no)） */
const duplicateSortOrder = (lines: string, revisions: string) =>
  `SELECT count(*) - count(DISTINCT (l.revision_id, l.sort_order)) FROM legacy.${lines} l
     JOIN legacy.${revisions} r ON r.id = l.revision_id AND r.is_latest`;

/** 1 つの明細で付帯区分が重なる行の数（新は unique(line_id, 付帯区分)） */
const duplicateAuxiliary = (table: string, parent: string) =>
  `SELECT count(*) - count(DISTINCT (${parent}, auxiliary_quantity_type_id)) FROM legacy.${table}`;

// 最新の（取消でない）請求／支払が参照する伝票。伝票の current_settlement_unit_id と突き合わせる
const LATEST_REFS = `
  SELECT r.unit_id, coalesce(f.purchase_document_id, f.sales_document_id) AS document_id
  FROM legacy.settlement_unit_revisions r JOIN legacy.settlement_unit_document_refs f ON f.revision_id = r.id
  WHERE r.is_latest AND NOT r.is_void`;
const CURRENT_MEMBERSHIP = `
  SELECT current_settlement_unit_id AS unit_id, id AS document_id FROM legacy.purchase_documents
  WHERE current_settlement_unit_id IS NOT NULL
  UNION ALL
  SELECT current_settlement_unit_id, id FROM legacy.sales_documents WHERE current_settlement_unit_id IS NOT NULL`;

/** 旧の未確定（仕入区分＝仕入、区分が重量清算、quantity = 0）。r は最新の仕入リビジョン、l はその明細 */
const UNCONFIRMED = `(d.kind = 0 AND c.purchase_pricing_mode = 1)`;
const PURCHASE_LINE_CATEGORY = `
  JOIN legacy.purchase_documents d ON d.id = r.document_id
  JOIN legacy.specs s ON s.id = l.spec_id JOIN legacy.items i ON i.id = s.item_id
  JOIN legacy.item_categories c ON c.id = i.category_id`;

/** 今のデータ（最新のリビジョンの明細）に無い明細を指すもの。m は document_id・line_id を持つ行 */
const missingLine = `NOT EXISTS (
  SELECT 1 FROM legacy.purchase_lines pl JOIN legacy.purchase_document_revisions pr ON pr.id = pl.revision_id AND pr.is_latest
  WHERE pr.document_id = m.document_id AND pl.id = m.line_id)
 AND NOT EXISTS (
  SELECT 1 FROM legacy.sales_lines sl JOIN legacy.sales_document_revisions sr ON sr.id = sl.revision_id AND sr.is_latest
  WHERE sr.document_id = m.document_id AND sl.id = m.line_id)`;

const BLOCKING: [string, string][] = [
  ["purchase_latest_revision", latestNotOne("purchase_documents", "purchase_document_revisions", "document_id")],
  ["sales_latest_revision", latestNotOne("sales_documents", "sales_document_revisions", "document_id")],
  ["settlement_latest_revision", latestNotOne("settlement_units", "settlement_unit_revisions", "unit_id")],
  [
    "latest_revision_not_max",
    `SELECT (${latestNotMax("purchase_documents", "purchase_document_revisions", "document_id")})
          + (${latestNotMax("sales_documents", "sales_document_revisions", "document_id")})
          + (${latestNotMax("settlement_units", "settlement_unit_revisions", "unit_id")})`,
  ],
  [
    "line_sort_order_duplicate",
    `SELECT (${duplicateSortOrder("purchase_lines", "purchase_document_revisions")})
          + (${duplicateSortOrder("sales_lines", "sales_document_revisions")})
          + (${duplicateSortOrder("settlement_unit_lines", "settlement_unit_revisions")})`,
  ],
  [
    "auxiliary_type_duplicate",
    `SELECT (${duplicateAuxiliary("purchase_line_auxiliaries", "line_id")})
          + (${duplicateAuxiliary("sales_line_auxiliaries", "line_id")})
          + (${duplicateAuxiliary("inventory_adjustment_auxiliaries", "inventory_adjustment_id")})`,
  ],
  // 例外単価は引き継がない（設計 §4.5・§4.6）。実際に使われていたら、依頼者に聞くまで止める
  ["unit_price_exceptions", `SELECT count(*) FROM legacy.unit_price_exceptions`],
  [
    "applied_unit_price_lines",
    `SELECT (SELECT count(*) FROM ${LATEST_PURCHASE_LINES} WHERE l.applied_unit_price_id IS NOT NULL)
          + (SELECT count(*) FROM ${LATEST_SALES_LINES} WHERE l.applied_unit_price_id IS NOT NULL)`,
  ],
  ["tax_rate_range", `SELECT count(*) FROM legacy.consumption_tax_rates WHERE rate_percent < 0 OR rate_percent >= 100`],
  ["system_company_partners", `SELECT greatest(count(*) - 1, 0) FROM legacy.partners WHERE is_system_company`],
  // 数量 ≠ 0 の CHECK がある間は、清算数量の 0（未確定に当たらない行）も移し替えを止める。CHECK を見送るかデータを直すかは依頼者が決める
  [
    "zero_quantity_not_unconfirmed",
    `SELECT count(*) FROM ${LATEST_PURCHASE_LINES} ${PURCHASE_LINE_CATEGORY} WHERE l.quantity = 0 AND NOT ${UNCONFIRMED}`,
  ],
  // numeric(18,4) に入れるため、単価は小数第 4 位まで（全リビジョン。版の snapshot にも入る）
  [
    "unit_price_scale",
    `SELECT (SELECT count(*) FROM legacy.purchase_lines WHERE unit_price <> round(unit_price, 4))
          + (SELECT count(*) FROM legacy.sales_lines WHERE unit_price <> round(unit_price, 4))
          + (SELECT count(*) FROM legacy.settlement_unit_lines WHERE unit_price <> round(unit_price, 4))`,
  ],
  [
    "seal_size_range",
    `SELECT count(*) FROM legacy.company_profiles WHERE abs(seal_size_mm) >= 10000 OR abs(square_seal_size_mm) >= 10000
       OR seal_size_mm::numeric <> round(seal_size_mm::numeric, 2)
       OR square_seal_size_mm::numeric <> round(square_seal_size_mm::numeric, 2)`,
  ],
  ["company_profile_rows", `SELECT greatest(count(*) - 1, 0) FROM legacy.company_profiles`],
  // 新しい CHECK（設計 §4）を旧データが満たすか
  ["partners_role", `SELECT count(*) FROM legacy.partners WHERE NOT (is_supplier OR is_customer OR is_system_company)`],
  [
    "partners_invoice_registration",
    `SELECT count(*) FROM legacy.partners WHERE has_invoice_registration
       AND (invoice_registration_number IS NULL OR invoice_registration_number !~ '^T[0-9]{13}$' OR invoice_effective_from IS NULL)`,
  ],
  // 調整項目の規格の印字は移すときに OFF にするので見ない
  [
    "item_categories_flags",
    `SELECT count(*) FROM legacy.item_categories WHERE (split_inventory_by_supplier AND NOT tracks_inventory)
       OR (allows_settlement_adjustment AND (purchase_pricing_mode <> 0 OR tracks_inventory OR split_inventory_by_supplier
         OR allows_surcharge OR allows_auxiliary_quantity OR allows_own_harvest OR uses_specs))`,
  ],
  ["stock_thresholds", `SELECT count(*) FROM legacy.stock_thresholds WHERE low_quantity > max_quantity`],
  [
    "settlement_transfer_due_date",
    `SELECT count(*) FROM ${LATEST_UNITS}
     WHERE (u.kind = 0 AND (r.transfer_due_date IS NULL OR r.transfer_due_date < r.issue_date))
        OR (u.kind = 1 AND r.transfer_due_date IS NOT NULL)`,
  ],
  // 数量 ≠ 0（仕入の清算数量の 0 は zero_quantity_not_unconfirmed で別に数える）
  [
    "quantity_nonzero",
    `SELECT (SELECT count(*) FROM ${LATEST_PURCHASE_LINES} WHERE l.gross_quantity = 0)
          + (SELECT count(*) FROM ${LATEST_SALES_LINES} WHERE l.quantity = 0)
          + (SELECT count(*) FROM legacy.settlement_unit_lines l
               JOIN legacy.settlement_unit_revisions r ON r.id = l.revision_id AND r.is_latest WHERE l.quantity = 0)`,
  ],
  [
    "sales_surcharge",
    `SELECT count(*) FROM ${LATEST_SALES_LINES}
     WHERE l.apply_surcharge AND (l.applied_surcharge_type_id IS NULL OR l.surcharge_name_snapshot IS NULL)`,
  ],
  [
    "inventory_delta",
    `SELECT (SELECT count(*) FROM legacy.inventory_adjustments WHERE quantity_delta <> quantity_after - quantity_before)
          + (SELECT count(*) FROM legacy.inventory_adjustment_auxiliaries WHERE quantity_delta <> quantity_after - quantity_before)`,
  ],
  ["cash_entry_amount", `SELECT count(*) FROM legacy.settlement_entries WHERE kind IN (0, 1) AND amount = 0`],
  // 相殺の TX に請求と支払の両方があり、世代が 1 件以上ある
  [
    "offset_units_generations",
    `SELECT count(*) FROM legacy.settlement_entries e WHERE e.kind = 2 AND (e.receivable_unit_id IS NULL
       OR e.payable_unit_id IS NULL
       OR NOT EXISTS (SELECT 1 FROM legacy.settlement_offset_generations g WHERE g.entry_id = e.id)
       OR EXISTS (SELECT 1 FROM legacy.settlement_offset_generations g WHERE g.entry_id = e.id AND g.amount < 0))`,
  ],
  // 相殺ごとに is_latest の世代がちょうど 1 件で、それが世代番号の最大（新は最大の世代を今の額にする）
  [
    "offset_latest_generation",
    `SELECT count(*) FROM legacy.settlement_entries e WHERE e.kind = 2 AND EXISTS (
       SELECT 1 FROM legacy.settlement_offset_generations g WHERE g.entry_id = e.id
       HAVING count(*) FILTER (WHERE g.is_latest) <> 1
           OR max(g.generation_number) FILTER (WHERE g.is_latest) <> max(g.generation_number))`,
  ],
  // 新は取り消していない相殺を (請求, 支払) の組ごとに 1 本、繰越を元ごとに 1 本に部分一意で絞る。余りは写せない
  [
    "offset_live_pair_duplicate",
    `SELECT coalesce(sum(n - 1), 0) FROM (SELECT count(*) AS n FROM legacy.settlement_entries
       WHERE kind = 2 AND NOT is_cancelled GROUP BY receivable_unit_id, payable_unit_id HAVING count(*) > 1) x`,
  ],
  [
    "carryover_live_from_duplicate",
    `SELECT coalesce(sum(n - 1), 0) FROM (SELECT count(*) AS n FROM legacy.settlement_entries
       WHERE kind = 3 AND NOT is_cancelled GROUP BY carryover_from_unit_id HAVING count(*) > 1) x`,
  ],
  [
    "carryover_units",
    `SELECT count(*) FROM legacy.settlement_entries e
       LEFT JOIN legacy.settlement_units f ON f.id = e.carryover_from_unit_id
       LEFT JOIN legacy.settlement_units t ON t.id = e.carryover_to_unit_id
     WHERE e.kind = 3 AND (f.id IS NULL OR t.id IS NULL OR f.id = t.id OR f.kind <> t.kind OR e.amount <= 0)`,
  ],
  // 新の繰越の読み取りは carryovers.partner_id で絞る。元か先の取引先と食い違う繰越は、外へ繰越済みの元を候補に出してしまう
  [
    "carryover_partner_mismatch",
    `SELECT count(*) FROM legacy.settlement_entries e WHERE e.kind = 3 AND NOT e.is_cancelled AND EXISTS (
       SELECT 1 FROM legacy.settlement_unit_revisions r WHERE r.is_latest
         AND r.unit_id IN (e.carryover_from_unit_id, e.carryover_to_unit_id)
         AND r.partner_id IS DISTINCT FROM e.primary_partner_id)`,
  ],
  // 削除した請求／支払に取り消していない相殺・繰越が残っていない（新の読み取りは、削除が必ず相殺・繰越を取り消す前提。計画で決めたこと 12）
  [
    "void_unit_live_offset_carryover",
    `SELECT count(*) FROM legacy.settlement_entries e WHERE e.kind IN (2, 3) AND NOT e.is_cancelled AND EXISTS (
       SELECT 1 FROM legacy.settlement_unit_revisions r WHERE r.is_latest AND r.is_void
         AND r.unit_id IN (e.receivable_unit_id, e.payable_unit_id, e.carryover_from_unit_id, e.carryover_to_unit_id))`,
  ],
  // 入金は請求に、出金は支払に充当する（新は複合 FK で守る）
  [
    "allocation_side",
    `SELECT count(*) FROM legacy.settlement_allocations a JOIN legacy.settlement_entries e ON e.id = a.entry_id
       LEFT JOIN legacy.settlement_units u ON u.id = coalesce(a.receivable_unit_id, a.payable_unit_id)
     WHERE e.kind NOT IN (0, 1) OR u.kind IS DISTINCT FROM e.kind
        OR (a.receivable_unit_id IS NOT NULL AND e.kind <> 0) OR (a.payable_unit_id IS NOT NULL AND e.kind <> 1)`,
  ],
  [
    "refund_allocation_side",
    `SELECT count(*) FROM legacy.settlement_refund_allocations a
       JOIN legacy.settlement_entries s ON s.id = a.source_entry_id
       JOIN legacy.settlement_entries f ON f.id = a.refund_entry_id
     WHERE s.kind NOT IN (0, 1) OR s.kind <> f.kind`,
  ],
  // 1 つの伝票は請求／支払の高々 1 つに属し、属する先の側が正しい（仕入は支払、販売は請求、収穫は無し）
  [
    "document_membership",
    `SELECT (SELECT count(*) FROM (SELECT document_id FROM (${LATEST_REFS}) x GROUP BY document_id
                                   HAVING count(DISTINCT unit_id) > 1) y)
          + (SELECT count(*) FROM legacy.purchase_documents d
               LEFT JOIN legacy.settlement_units u ON u.id = d.current_settlement_unit_id
             WHERE d.current_settlement_unit_id IS NOT NULL AND (d.kind <> 0 OR u.kind <> 1))
          + (SELECT count(*) FROM legacy.sales_documents d JOIN legacy.settlement_units u ON u.id = d.current_settlement_unit_id
             WHERE u.kind <> 0)`,
  ],
  // 最新の請求／支払の参照と、伝票の current_settlement_unit_id が食い違わない（新は伝票の側で所属を引く）
  // 片方にだけある（請求／支払, 伝票）の組を両向きで数える
  [
    "settlement_refs_mismatch",
    `SELECT (SELECT count(*) FROM ((${LATEST_REFS}) EXCEPT ALL (${CURRENT_MEMBERSHIP})) a)
          + (SELECT count(*) FROM ((${CURRENT_MEMBERSHIP}) EXCEPT ALL (${LATEST_REFS})) b)`,
  ],
];

const INFO: [string, string][] = [
  // 集計で除かれる伝票（旧も同じく除く）
  [
    "purchase_header_partner_null",
    `SELECT count(*) FROM legacy.purchase_documents d
       JOIN legacy.purchase_document_revisions r ON r.document_id = d.id AND r.is_latest
     WHERE d.kind = 0 AND r.default_partner_id IS NULL`,
  ],
  // 調整項目の区分で規格の印字が ON の行。移すときに OFF にする（新の CHECK）
  [
    "adjustment_category_print_spec_forced_off",
    `SELECT count(*) FROM legacy.item_categories WHERE allows_settlement_adjustment AND print_spec_on_documents`,
  ],
  // 移すときに既存の番号の最大へ合わせる（設計 §4.6）ので報告だけ
  [
    "number_sequence_behind",
    `SELECT count(*) FROM legacy.number_sequences s WHERE s.last_value < (
       SELECT max((regexp_match(n, '^[A-Z]+-[0-9]{6}-([0-9]+)$'))[1]::int) FROM (
         SELECT document_number AS n FROM legacy.purchase_documents UNION ALL
         SELECT document_number FROM legacy.sales_documents UNION ALL
         SELECT unit_number FROM legacy.settlement_units) x
       WHERE n LIKE s.scope || '-' || s.period || '-%')`,
  ],
  // 組み立ての prune と同じ規則で外す（設計 §6.4）
  [
    "print_layout_missing_lines",
    `SELECT (SELECT count(*) FROM legacy.settlement_print_merge_members m
               JOIN legacy.settlement_print_merge_groups g ON g.id = m.group_id
               JOIN legacy.settlement_unit_revisions r ON r.id = g.revision_id AND r.is_latest WHERE ${missingLine})
          + (SELECT count(*) FROM legacy.settlement_print_line_specs m
               JOIN legacy.settlement_unit_revisions r ON r.id = m.revision_id AND r.is_latest WHERE ${missingLine})`,
  ],
  // Q-068 の補い方の対象
  [
    "allocation_negative_infinity",
    `SELECT count(*) FROM legacy.settlement_allocations WHERE allocation_date = '-infinity' OR created_at = '-infinity'`,
  ],
  // 明細 0 行の未算入の販売（削除を除く）。WinUI の自動作成は束ねるが、Web は区分が無いので束ねない（F-058）
  [
    "sales_unsettled_no_lines",
    `SELECT count(*) FROM legacy.sales_documents d
       JOIN legacy.sales_document_revisions r ON r.document_id = d.id AND r.is_latest AND NOT r.is_void
     WHERE d.current_settlement_unit_id IS NULL
       AND NOT EXISTS (SELECT 1 FROM legacy.sales_lines l WHERE l.revision_id = r.id)`,
  ],
];

async function counts(tx: Db, items: [string, string][]): Promise<PrecheckItem[]> {
  const out: PrecheckItem[] = [];
  for (const [name, q] of items) {
    const rows = await tx.execute<{ n: string | number }>(sql.raw(`SELECT (${q}) AS n`));
    out.push({ name, count: Number(rows[0].n) });
  }
  return out;
}

export async function precheck(tx: Db): Promise<PrecheckReport> {
  return { blocking: await counts(tx, BLOCKING), info: await counts(tx, INFO) };
}
