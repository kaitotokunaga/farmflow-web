// 責務: 移行の後の照合（設計 §6.6 の 9 項目）。移行と同じトランザクションで流し、1 つでもずれたら CutoverCheckError を投げて全体を戻す
import { isDeepStrictEqual } from "node:util";

import { sql } from "drizzle-orm";

import { settlementVersionSnapshot } from "@/features/settlements/rules/version-snapshot";
import type { AppDataStore } from "@/legacy-port/abstractions/app-data-store";
import { build } from "@/legacy-port/services/settlement-print-assembler";
import type { Db } from "@/platform/db/client";

import { EXISTING_NUMBERS } from "./copy-numbering";
import { LEGACY_ENUMS as E, enumCase, ensureEnumError } from "./legacy-enum";
import { toSnapshotLine } from "./snapshots/build-settlement-versions";

type Row = Record<string, unknown>;

/** 照合のずれ。item は §6.6 の項目名、diffs はずれた最初の 5 件（キーと値） */
export class CutoverCheckError extends Error {
  constructor(
    readonly item: string,
    readonly diffs: Row[],
  ) {
    super(`移行の照合がずれた（${item}）: ${JSON.stringify(diffs)}`);
    this.name = "CutoverCheckError";
  }
}

const rows = async (tx: Db, query: string): Promise<Row[]> =>
  [...(await tx.execute<Row>(sql.raw(query)))].map((r) => ({ ...r }));

/** 旧にだけある行（side = legacy）と新にだけある行（side = new）を最初の 5 件まで。列の並びと型は両方そろえる */
async function sameRows(tx: Db, item: string, legacy: string, current: string): Promise<void> {
  const diffs = await rows(
    tx,
    `(SELECT 'legacy' AS side, * FROM ((${legacy}) EXCEPT ALL (${current})) a)
     UNION ALL (SELECT 'new' AS side, * FROM ((${current}) EXCEPT ALL (${legacy})) b)
     LIMIT 5`,
  );
  if (diffs.length > 0) throw new CutoverCheckError(item, diffs);
}

// 種まきが足す行があるマスタは、旧の ID を持つ行だけ数える（旧に同じ ID があれば旧の値が残る。§7）
const seeded = (table: string, legacy = table) => `"${table}" n WHERE n.id IN (SELECT id FROM legacy."${legacy}")`;
const latest = (lines: string, revisions: string) =>
  `legacy."${lines}" l JOIN legacy."${revisions}" r ON r.id = l.revision_id AND r.is_latest`;

/** 行数の照合の組（旧の FROM, 新の FROM）。number_sequences は §6.6 の採番で見る（番号だけある scope・period を足すので件数は合わない） */
export const ROW_COUNT_PAIRS: [string, string, string][] = [
  ["partners", "legacy.partners", seeded("partners")],
  ["units", "legacy.units", seeded("units")],
  ["tax_categories", "legacy.tax_categories", seeded("tax_categories")],
  ["consumption_tax_rates", "legacy.consumption_tax_rates", seeded("consumption_tax_rates")],
  ["rounding_rules", "legacy.rounding_rules", seeded("rounding_rules")],
  ["item_categories", "legacy.item_categories", seeded("item_categories")],
  ["surcharge_types", "legacy.surcharge_types", "surcharge_types"],
  ["auxiliary_quantity_types", "legacy.auxiliary_quantity_types", "auxiliary_quantity_types"],
  ["items", "legacy.items", seeded("items")],
  ["specs", "legacy.specs", seeded("specs")],
  ["company_profile", "legacy.company_profiles", "company_profile"],
  ["purchase_documents", "legacy.purchase_documents", "purchase_documents"],
  ["purchase_lines", latest("purchase_lines", "purchase_document_revisions"), "purchase_lines"],
  [
    "purchase_line_auxiliaries",
    `legacy.purchase_line_auxiliaries a JOIN ${latest("purchase_lines", "purchase_document_revisions")} ON l.id = a.line_id`,
    "purchase_line_auxiliaries",
  ],
  ["purchase_document_versions", "legacy.purchase_document_revisions", "purchase_document_versions"],
  ["sales_documents", "legacy.sales_documents", "sales_documents"],
  ["sales_lines", latest("sales_lines", "sales_document_revisions"), "sales_lines"],
  [
    "sales_line_auxiliaries",
    `legacy.sales_line_auxiliaries a JOIN ${latest("sales_lines", "sales_document_revisions")} ON l.id = a.line_id`,
    "sales_line_auxiliaries",
  ],
  ["sales_document_versions", "legacy.sales_document_revisions", "sales_document_versions"],
  ["settlement_units", "legacy.settlement_units", "settlement_units"],
  [
    "settlement_adjustment_lines",
    latest("settlement_unit_lines", "settlement_unit_revisions"),
    "settlement_adjustment_lines",
  ],
  ["settlement_unit_versions", "legacy.settlement_unit_revisions", "settlement_unit_versions"],
  ["cash_entries", "legacy.settlement_entries WHERE kind IN (0, 1)", "cash_entries"],
  ["offsets", "legacy.settlement_entries WHERE kind = 2", "offsets"],
  ["carryovers", "legacy.settlement_entries WHERE kind = 3", "carryovers"],
  ["cash_allocations", "legacy.settlement_allocations", "cash_allocations"],
  ["cash_refund_allocations", "legacy.settlement_refund_allocations", "cash_refund_allocations"],
  ["offset_generations", "legacy.settlement_offset_generations", "offset_generations"],
  ["inventory_adjustments", "legacy.inventory_adjustments", "inventory_adjustments"],
  ["inventory_adjustment_auxiliaries", "legacy.inventory_adjustment_auxiliaries", "inventory_adjustment_auxiliaries"],
  ["backup_history", "legacy.backup_history", "backup_history"],
];

export type RowCount = { table: string; legacy: number; migrated: number };

/** 表ごとの旧と新の件数（新は、種まきのあるマスタでは旧の ID を持つ行だけ） */
export async function rowCounts(tx: Db): Promise<RowCount[]> {
  const out: RowCount[] = [];
  for (const [table, from, to] of ROW_COUNT_PAIRS) {
    const [r] = await rows(
      tx,
      `SELECT (SELECT count(*) FROM ${from})::int AS a, (SELECT count(*) FROM ${to})::int AS b`,
    );
    out.push({ table, legacy: Number(r.a), migrated: Number(r.b) });
  }
  return out;
}

const LATEST_UNITS = `legacy.settlement_units u JOIN legacy.settlement_unit_revisions r ON r.unit_id = u.id AND r.is_latest`;
// 新の請求／支払と、その最新の版
const LATEST_VERSIONS = `settlement_units u LEFT JOIN settlement_unit_versions v ON v.unit_id = u.id AND v.version = u.version`;
const bucketSum = (field: string) =>
  `(SELECT coalesce(sum((b->>'${field}')::int), 0)::int FROM jsonb_array_elements(v.snapshot->'taxBuckets') b)`;

/** 最新のリビジョンの明細の合計（外税・内税） */
const legacyDocumentTotals = (doc: string, lines: string, revisions: string) => `
  SELECT r.document_id AS id, r.tax_excluded_total AS ex,
    (SELECT coalesce(sum(l.line_amount), 0)::int FROM legacy."${lines}" l WHERE l.revision_id = r.id AND l.unit_price_tax_mode = 1) AS inc
  FROM legacy."${revisions}" r JOIN legacy."${doc}" d ON d.id = r.document_id WHERE r.is_latest`;
const documentTotals = (doc: string, lines: string) => `
  SELECT d.id,
    (SELECT coalesce(sum(l.line_amount), 0)::int FROM "${lines}" l WHERE l.document_id = d.id AND l.unit_price_tax_mode = 'exclusive') AS ex,
    (SELECT coalesce(sum(l.line_amount), 0)::int FROM "${lines}" l WHERE l.document_id = d.id AND l.unit_price_tax_mode = 'inclusive') AS inc
  FROM "${doc}" d`;

const scope = (expr: string) => enumCase(expr, E.numberScope, "number_scope", "number_sequences.scope");

/** 在庫・付帯の在庫の旧との差（新は確定で在庫を 0 にするなど数え方が変わるので、一致は求めず報告だけにする。それぞれ最初の 20 件。what で見分ける） */
async function inventoryDiffs(tx: Db): Promise<Row[]> {
  const pair = (what: string, cols: string, table: string) => {
    const legacy = `SELECT ${cols} FROM legacy.${table}`;
    const current = `SELECT ${cols} FROM ${table}`;
    return rows(
      tx,
      `SELECT '${what}' AS what, * FROM (
         (SELECT 'legacy' AS side, * FROM ((${legacy}) EXCEPT ALL (${current})) a)
         UNION ALL (SELECT 'new' AS side, * FROM ((${current}) EXCEPT ALL (${legacy})) b)) d LIMIT 20`,
    );
  };
  return [
    ...(await pair("在庫", "spec_id, partner_id, quantity", "inventory_balances")),
    ...(await pair(
      "付帯の在庫",
      "spec_id, partner_id, auxiliary_quantity_type_id, quantity",
      "inventory_balance_auxiliaries",
    )),
  ];
}

export async function postcheck(tx: Db, store: AppDataStore): Promise<Row[]> {
  await ensureEnumError(tx);
  for (const mv of [
    "mv_partner_activity_summaries",
    "inventory_balances",
    "inventory_balance_auxiliaries",
    "mv_document_daily_totals",
  ]) {
    await tx.execute(sql.raw(`REFRESH MATERIALIZED VIEW legacy."${mv}"`));
  }

  // 1. 行数
  const counts = (await rowCounts(tx)).filter((c) => c.legacy !== c.migrated);
  if (counts.length > 0) throw new CutoverCheckError("行数", counts.slice(0, 5));

  // 2. 取引先ごとの金額（全列）
  const partnerColumns = `partner_id, partner_name::text, is_supplier, is_customer, receivable_open, payable_open,
    unassigned_receivable_tax_excluded, unassigned_receivable_tax_included, unassigned_payable_tax_excluded,
    unassigned_payable_tax_included, deposit_balance, prepaid_balance, purchase_count, payable_target_total, sales_count,
    receivable_target_total`;
  await sameRows(
    tx,
    "取引先ごとの金額",
    `SELECT ${partnerColumns} FROM legacy.mv_partner_activity_summaries`,
    `SELECT ${partnerColumns} FROM partner_activity_summaries`,
  );

  // 3. 請求／支払ごとの金額: 金額と状態の列は旧の最新リビジョンと同じ（そのまま移した）
  await sameRows(
    tx,
    "請求／支払ごとの金額",
    `SELECT u.id, r.documents_total_excluding_tax, r.adjustments_total_excluding_tax, r.tax_total, r.clearing_amount,
       r.offset_amount, r.carryover_amount, r.target_amount, r.allocated_cash_total, r.difference,
       ${enumCase("r.cash_progress", E.cashProgress, "cash_progress", "settlement_unit_revisions.cash_progress")},
       ${enumCase("r.reconciliation_status", E.needsSettlement, "boolean", "settlement_unit_revisions.reconciliation_status")},
       ${enumCase("r.delivery_status", E.deliveryStatus, "delivery_status", "settlement_unit_revisions.delivery_status")},
       u.has_been_fully_settled, r.is_void, r.revision_number
     FROM ${LATEST_UNITS}`,
    `SELECT id, documents_total, adjustments_total, tax_total, clearing_amount, offset_amount, carryover_amount,
       target_amount, allocated_total, difference, cash_progress, needs_settlement, delivery_status,
       has_been_fully_settled, voided_at IS NOT NULL, version
     FROM settlement_units`,
  );
  // 最新の版: 凍結した 4 つの金額は旧の列と同じ。税バケットの税額の合計が tax_total、税込の合計が clearing_amount
  // 相殺・繰越・対象額は印刷の時点で計算する値（§4.4.1）なので比べない
  await sameRows(
    tx,
    "請求／支払ごとの金額",
    `SELECT u.id, r.documents_total_excluding_tax, r.adjustments_total_excluding_tax, r.tax_total, r.clearing_amount,
       r.tax_total AS bucket_tax, r.clearing_amount AS bucket_included
     FROM ${LATEST_UNITS}`,
    `SELECT u.id, (v.snapshot->'amounts'->>'documentsTotal')::int, (v.snapshot->'amounts'->>'adjustmentsTotal')::int,
       (v.snapshot->'amounts'->>'taxTotal')::int, (v.snapshot->'amounts'->>'clearingAmount')::int,
       ${bucketSum("taxAmount")}, ${bucketSum("taxIncluded")}
     FROM ${LATEST_VERSIONS}`,
  );

  // 4. 版ごとの金額: taxBuckets が旧の tax_buckets と行ごとに同じ。旧に税バケットの無い最新の版は組み立てが計算し直すので、3 の合計で見る
  await sameRows(
    tx,
    "版ごとの金額",
    `SELECT revision_id AS id, tax_category_id, name_snapshot::text, rate_percent, tax_excluded, tax_amount, tax_included
     FROM legacy.settlement_unit_tax_buckets`,
    `SELECT v.id, (b->>'taxCategoryId')::uuid, b->>'name', (b->>'ratePercent')::numeric, (b->>'taxExcluded')::int,
       (b->>'taxAmount')::int, (b->>'taxIncluded')::int
     FROM settlement_unit_versions v
       JOIN settlement_units u ON u.id = v.unit_id
       CROSS JOIN jsonb_array_elements(v.snapshot->'taxBuckets') b
     WHERE v.version <> u.version OR EXISTS (SELECT 1 FROM legacy.settlement_unit_tax_buckets t WHERE t.revision_id = v.id)`,
  );

  // 5. 伝票ごとの金額: 明細の合計（外税・内税）が最新のリビジョンと同じ。旧の外税は tax_excluded_total、内税は明細の合計
  await sameRows(
    tx,
    "伝票ごとの金額",
    `${legacyDocumentTotals("purchase_documents", "purchase_lines", "purchase_document_revisions")}
     UNION ALL ${legacyDocumentTotals("sales_documents", "sales_lines", "sales_document_revisions")}`,
    `${documentTotals("purchase_documents", "purchase_lines")} UNION ALL ${documentTotals("sales_documents", "sales_lines")}`,
  );

  // 6. 在庫: 数え方が変わったので一致を求めない（差は呼び出し側が報告に出す）

  // 7. 日ごとの実績: 旧の stream 0／1 は purchase／sales、旧の amount_total は外税の列
  await sameRows(
    tx,
    "日ごとの実績",
    `SELECT biz_date, CASE stream WHEN 0 THEN 'purchase' WHEN 1 THEN 'sales' END, doc_count, amount_total
     FROM legacy.mv_document_daily_totals`,
    `SELECT biz_date, stream, doc_count, amount_tax_excluded FROM document_daily_totals`,
  );

  // 8. スナップショット: 全部を zod で検証し、最新の版の明細行・調整行が legacy-port の組み立てに旧データを入れた結果と同じ
  const diffs: Row[] = [];
  for (const v of await rows(tx, `SELECT id, snapshot FROM settlement_unit_versions ORDER BY id`)) {
    const parsed = settlementVersionSnapshot.safeParse(v.snapshot);
    if (!parsed.success) diffs.push({ versionId: v.id, zod: parsed.error.message });
  }
  for (const v of await rows(
    tx,
    `SELECT u.id, v.snapshot, u.voided_at IS NOT NULL AS voided FROM ${LATEST_VERSIONS} ORDER BY u.id`,
  )) {
    // 取消した請求／支払は旧の store に載らない（旧と同じ）。最新の版があることだけ見る（zod は上、金額・税バケットは 3・4 で見た）
    if (v.voided) {
      if (v.snapshot == null) diffs.push({ unitId: v.id, snapshot: "取消の最新の版が無い" });
      continue;
    }
    const unit = store.findSettlementUnit(v.id as string);
    if (unit === null) {
      diffs.push({ unitId: v.id, store: "旧に無い" });
      continue;
    }
    const printed = build(store, unit, unit.issueDate);
    // 版は jsonb を通るので、組み立ての結果も JSON にしてから比べる（undefined の列を落とす）
    const expected = JSON.parse(
      JSON.stringify({
        lines: printed.lines.map(toSnapshotLine),
        adjustments: printed.adjustmentLines.map(toSnapshotLine),
      }),
    ) as unknown;
    const snapshot = (v.snapshot ?? {}) as { lines?: unknown; adjustments?: unknown };
    const actual = { lines: snapshot.lines, adjustments: snapshot.adjustments };
    if (!isDeepStrictEqual(actual, expected)) diffs.push({ unitId: v.id, actual, expected });
  }
  if (diffs.length > 0) throw new CutoverCheckError("スナップショット", diffs.slice(0, 5));

  // 単価: 規格ごとに、当初の改定の 2 つの単価 = 旧の規格の単価
  await sameRows(
    tx,
    "単価の当初",
    `SELECT id AS spec_id, purchase_unit_price, sales_unit_price FROM legacy.specs`,
    `SELECT l.spec_id, l.purchase_unit_price, l.sales_unit_price FROM price_revision_lines l
     JOIN price_revisions r ON r.id = l.revision_id WHERE r.memo = '当初'`,
  );

  // 9. 採番: 全 scope・period で last_value が既存の番号の連番の最大と旧の last_value 以上
  const behind = await rows(
    tx,
    `SELECT x.scope, x.period, x.expected, s.last_value
     FROM (SELECT ${scope("scope")} AS scope, period, max_value AS expected FROM (${EXISTING_NUMBERS}) e
           UNION ALL SELECT ${scope("scope")}, period, last_value FROM legacy.number_sequences) x
     LEFT JOIN number_sequences s ON s.scope = x.scope AND s.period = x.period
     WHERE s.last_value IS NULL OR s.last_value < x.expected
     LIMIT 5`,
  );
  if (behind.length > 0) throw new CutoverCheckError("採番", behind);

  return inventoryDiffs(tx);
}
