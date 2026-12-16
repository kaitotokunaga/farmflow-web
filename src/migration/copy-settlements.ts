// 責務: 請求／支払の今の状態・調整行・print_layout と、入出金・充当・返金充当・相殺・世代・繰越を legacy から public へ移す（設計 §6.1・§6.4）。版の行は作らない（TypeScript の組み立てで作る。Task 8）
// 伝票が settlement_unit_id で請求／支払を指すので、copyDocuments より先に流す
import type { Db } from "@/platform/db/client";

import { LEGACY_ENUMS as E, enumCase, ensureEnumError, runAll } from "./legacy-enum";

/** 1 つのリビジョンの印刷調整（設計 §4.4.2 の形）。rev はリビジョン ID の列 */
export const printLayoutSql = (rev: string) => `jsonb_build_object(
  'mergeGroups', coalesce((
    SELECT jsonb_agg(jsonb_build_object(
      'id', g.id, 'sortOrder', g.sort_order, 'displayDate', g.display_date, 'displayItemId', g.display_item_id,
      'displayPartnerId', g.display_partner_id, 'memo', g.memo, 'showSpec', g.show_spec,
      'members', coalesce((
        SELECT jsonb_agg(jsonb_build_object('documentId', m.document_id, 'lineId', m.line_id, 'specId', m.spec_id,
          'sourcePartnerId', m.source_partner_id) ORDER BY m.id)
        FROM legacy.settlement_print_merge_members m WHERE m.group_id = g.id), '[]'::jsonb)
    ) ORDER BY g.sort_order, g.id)
    FROM legacy.settlement_print_merge_groups g WHERE g.revision_id = ${rev}), '[]'::jsonb),
  'lineSpecs', coalesce((
    SELECT jsonb_agg(jsonb_build_object('documentId', s.document_id, 'lineId', s.line_id, 'showSpec', s.show_spec)
      ORDER BY s.document_id, s.line_id)
    FROM legacy.settlement_print_line_specs s WHERE s.revision_id = ${rev}), '[]'::jsonb))`;

const side = (expr: string, label: string) => enumCase(expr, E.settlementSide, "settlement_side", label);

export async function copySettlements(tx: Db): Promise<void> {
  await ensureEnumError(tx);
  await runAll(tx, [
    // 金額と状態の列は最新のリビジョンの値をそのまま入れる（計算し直さない）
    `INSERT INTO settlement_units (id, side, unit_number, partner_id, name, issue_date, transfer_due_date, seal_choice,
       delivery_status, memo, internal_memo, print_layout, documents_total, adjustments_total, tax_total, clearing_amount,
       offset_amount, carryover_amount, target_amount, allocated_total, difference, cash_progress, needs_settlement,
       has_been_fully_settled, voided_at, version, created_at, updated_at)
     SELECT u.id, ${side("u.kind", "settlement_units.kind")}, u.unit_number, r.partner_id, r.name, r.issue_date,
       r.transfer_due_date, ${enumCase("r.seal_choice", E.sealChoice, "seal_choice", "settlement_unit_revisions.seal_choice")},
       ${enumCase("r.delivery_status", E.deliveryStatus, "delivery_status", "settlement_unit_revisions.delivery_status")},
       r.memo, r.internal_memo, ${printLayoutSql("r.id")}, r.documents_total_excluding_tax,
       r.adjustments_total_excluding_tax, r.tax_total, r.clearing_amount, r.offset_amount, r.carryover_amount,
       r.target_amount, r.allocated_cash_total, r.difference,
       ${enumCase("r.cash_progress", E.cashProgress, "cash_progress", "settlement_unit_revisions.cash_progress")},
       ${enumCase("r.reconciliation_status", E.needsSettlement, "boolean", "settlement_unit_revisions.reconciliation_status")},
       u.has_been_fully_settled, CASE WHEN r.is_void THEN r.created_at END, r.revision_number, u.created_at, r.created_at
     FROM legacy.settlement_units u
     JOIN legacy.settlement_unit_revisions r ON r.unit_id = u.id AND r.is_latest`,
    `INSERT INTO settlement_adjustment_lines (id, unit_id, line_no, spec_id, name, quantity, measure_unit_id, unit_name,
       unit_price, unit_price_tax_mode, sign, amount, tax_category_id, memo)
     SELECT l.id, r.unit_id, l.sort_order + 1, l.spec_id, l.name, l.quantity, l.measure_unit_id, l.unit_name, l.unit_price,
       ${enumCase("l.unit_price_tax_mode", E.unitPriceTaxMode, "unit_price_tax_mode", "settlement_unit_lines.unit_price_tax_mode")},
       ${enumCase("l.sign", E.adjustmentSign, "adjustment_sign", "settlement_unit_lines.sign")},
       l.amount_excluding_tax, l.tax_category_id, l.memo
     FROM legacy.settlement_unit_lines l
     JOIN legacy.settlement_unit_revisions r ON r.id = l.revision_id AND r.is_latest`,
    // entries の kind は 0・1 が入出金、2 が相殺、3 が繰越。ほかの値は止める
    `SELECT pg_temp.legacy_enum_error('settlement_entries.kind=' || kind) FROM legacy.settlement_entries
     WHERE kind NOT IN (0, 1, 2, 3)`,
    `INSERT INTO cash_entries (id, side, partner_id, entry_date, amount, memo, replaces_entry_id, cancelled, cancelled_at,
       created_at)
     SELECT id, ${side("kind", "settlement_entries.kind")}, primary_partner_id, entry_date, amount, memo,
       replaces_entry_id, is_cancelled, cancelled_at, created_at
     FROM legacy.settlement_entries WHERE kind IN (0, 1)`,
    `INSERT INTO offsets (id, partner_id, receivable_unit_id, payable_unit_id, offset_date, cancelled, cancelled_at,
       created_at)
     SELECT id, primary_partner_id, receivable_unit_id, payable_unit_id, entry_date, is_cancelled, cancelled_at, created_at
     FROM legacy.settlement_entries WHERE kind = 2`,
    // 旧の世代には時刻も日付も無いので、相殺の created_at と entry_date を入れる。メモは最新の世代（世代番号の最大）だけ
    `INSERT INTO offset_generations (offset_id, generation, amount, offset_date, memo, created_at)
     SELECT g.entry_id, g.generation_number, g.amount, e.entry_date,
       CASE WHEN g.generation_number = max(g.generation_number) OVER (PARTITION BY g.entry_id) THEN e.memo END, e.created_at
     FROM legacy.settlement_offset_generations g JOIN legacy.settlement_entries e ON e.id = g.entry_id`,
    // side は元の請求／支払の side
    `INSERT INTO carryovers (id, partner_id, side, from_unit_id, to_unit_id, amount, carryover_date, cancelled,
       cancelled_at, created_at)
     SELECT e.id, e.primary_partner_id, ${side("u.kind", "settlement_units.kind")}, e.carryover_from_unit_id,
       e.carryover_to_unit_id, e.amount, e.entry_date, e.is_cancelled, e.cancelled_at, e.created_at
     FROM legacy.settlement_entries e JOIN legacy.settlement_units u ON u.id = e.carryover_from_unit_id
     WHERE e.kind = 3`,
    // 充当日・作成時刻が -infinity の行は、入金 TX の日付・作成時刻で補う（Q-068）
    `INSERT INTO cash_allocations (id, side, cash_entry_id, settlement_unit_id, amount, allocation_date, cancelled,
       cancelled_at, created_at)
     SELECT a.id, CASE WHEN a.receivable_unit_id IS NOT NULL THEN 'receivable' ELSE 'payable' END::settlement_side,
       a.entry_id, coalesce(a.receivable_unit_id, a.payable_unit_id), a.amount,
       CASE WHEN a.allocation_date = '-infinity' THEN e.entry_date ELSE a.allocation_date END,
       a.is_cancelled, a.cancelled_at,
       CASE WHEN a.created_at = '-infinity' THEN e.created_at ELSE a.created_at END
     FROM legacy.settlement_allocations a JOIN legacy.settlement_entries e ON e.id = a.entry_id`,
    // side は元の TX の side
    `INSERT INTO cash_refund_allocations (id, side, source_entry_id, refund_entry_id, amount, cancelled, cancelled_at,
       created_at)
     SELECT a.id, ${side("e.kind", "settlement_entries.kind")}, a.source_entry_id, a.refund_entry_id, a.amount,
       a.is_cancelled, a.cancelled_at, a.created_at
     FROM legacy.settlement_refund_allocations a JOIN legacy.settlement_entries e ON e.id = a.source_entry_id`,
  ]);
}
