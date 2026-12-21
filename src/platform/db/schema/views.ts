// 責務: 集計ビュー 8 つ（設計 §5・在庫の動きは 2026-12-12 §5.1）。式は旧 MV（src/migration/legacy-schema.sql）を新の表に読み替えたもので、変えない
// security_invoker: 呼び出した人の権限と RLS で表を読む（anon・authenticated は表の権限が無いので、ビューからも読めない）
import { sql } from "drizzle-orm";
import { boolean, date, integer, numeric, pgView, text, timestamp, uuid } from "drizzle-orm/pg-core";

import { adjustmentReason, settlementSide } from "./enums";

const qty = (name: string) => numeric(name, { precision: 18, scale: 4 });

/**
 * 在庫の動き 1 行ずつ（設計 2026-12-12 §5.1）。仕入・収穫・紐づけない販売は明細 1 行、紐づけた販売は紐づけ 1 つにつき 1 行、調整は 1 行。
 * 数え方（ADR 020・設計 2026-12-11 §4.2）: 重量清算の仕入明細は確定（fixed_at）するまで総重量・確定したら 0、標準は数量。
 * 確定した明細への紐づけは引かない。紐づけない販売は重量清算の区分では引かない。数えない動きも quantity 0 と excluded を付けて出す。
 * キー（spec_id・partner_id）は在庫と同じ: 紐づけた販売は仕入の明細の規格×仕入先。仕入先で分けない区分は仕入先 NULL
 */
export const inventoryMovements = pgView("inventory_movements", {
  kind: text("kind", { enum: ["purchase", "harvest", "sales", "stocktake"] }).notNull(),
  specId: uuid("spec_id").notNull(),
  partnerId: uuid("partner_id"),
  /** 仕入先の列に出す名前の元（分けない区分でも持つ） */
  sourcePartnerId: uuid("source_partner_id"),
  customerId: uuid("customer_id"),
  bizDate: date("biz_date").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
  documentId: uuid("document_id"),
  documentNumber: text("document_number"),
  lineId: uuid("line_id"),
  quantity: qty("quantity").notNull(),
  excluded: text("excluded", { enum: ["fixed", "unallocated"] }),
  /** 重量清算の仕入で清算重量が空 */
  settledPending: boolean("settled_pending").notNull(),
  memo: text("memo"),
  adjustmentId: uuid("adjustment_id"),
  reason: adjustmentReason("reason"),
  quantityBefore: qty("quantity_before"),
  quantityAfter: qty("quantity_after"),
  /** 紐づけた販売の行だけ: 紐づけの id と並び順（付帯を付ける最初の紐づけを選ぶ。F-042） */
  allocationId: uuid("allocation_id"),
  sortOrder: integer("sort_order"),
}).with({ securityInvoker: true }).as(sql`
SELECT pd.kind::text AS kind, pl.spec_id, CASE WHEN ic.split_inventory_by_supplier THEN pl.partner_id END AS partner_id,
  pl.partner_id AS source_partner_id, NULL::uuid AS customer_id, pd.purchase_date AS biz_date, pd.created_at,
  pd.id AS document_id, pd.document_number, pl.id AS line_id,
  CASE WHEN ic.pricing_mode = 'weight_settlement' THEN CASE WHEN pl.fixed_at IS NULL THEN COALESCE(pl.gross_quantity, 0) ELSE 0 END ELSE COALESCE(pl.quantity, 0) END AS quantity,
  CASE WHEN ic.pricing_mode = 'weight_settlement' AND pl.fixed_at IS NOT NULL THEN 'fixed' END AS excluded,
  ic.pricing_mode = 'weight_settlement' AND pl.quantity IS NULL AS settled_pending,
  pl.memo, NULL::uuid AS adjustment_id, NULL::adjustment_reason AS reason,
  NULL::numeric(18, 4) AS quantity_before, NULL::numeric(18, 4) AS quantity_after,
  NULL::uuid AS allocation_id, NULL::integer AS sort_order
FROM purchase_lines pl
JOIN purchase_documents pd ON pd.id = pl.document_id
JOIN specs s ON s.id = pl.spec_id
JOIN items i ON i.id = s.item_id
JOIN item_categories ic ON ic.id = i.category_id
WHERE pd.voided_at IS NULL AND ic.tracks_inventory
UNION ALL
SELECT 'sales', sl.spec_id, CASE WHEN ic.split_inventory_by_supplier THEN sl.source_partner_id END,
  sl.source_partner_id, sd.customer_id, sd.sales_date, sd.created_at, sd.id, sd.document_number, sl.id,
  CASE WHEN ic.pricing_mode = 'weight_settlement' THEN 0 ELSE -sl.quantity END,
  CASE WHEN ic.pricing_mode = 'weight_settlement' THEN 'unallocated' END,
  false, sl.memo, NULL, NULL, NULL, NULL, NULL, NULL
FROM sales_lines sl
JOIN sales_documents sd ON sd.id = sl.document_id
JOIN specs s ON s.id = sl.spec_id
JOIN items i ON i.id = s.item_id
JOIN item_categories ic ON ic.id = i.category_id
WHERE sd.voided_at IS NULL AND ic.tracks_inventory
  AND NOT EXISTS (SELECT 1 FROM sales_line_allocations x WHERE x.sales_line_id = sl.id)
UNION ALL
-- 紐づけのある販売明細は、紐づけた仕入の明細の規格×仕入先から引く
SELECT 'sales', pl.spec_id, CASE WHEN ic.split_inventory_by_supplier THEN pl.partner_id END,
  pl.partner_id, sd.customer_id, sd.sales_date, sd.created_at, sd.id, sd.document_number, sl.id,
  CASE WHEN pl.fixed_at IS NULL THEN -al.quantity ELSE 0 END,
  CASE WHEN pl.fixed_at IS NOT NULL THEN 'fixed' END,
  false, sl.memo, NULL, NULL, NULL, NULL, al.id, al.sort_order
FROM sales_line_allocations al
JOIN sales_lines sl ON sl.id = al.sales_line_id
JOIN sales_documents sd ON sd.id = sl.document_id
JOIN purchase_lines pl ON pl.id = al.purchase_line_id
JOIN specs s ON s.id = pl.spec_id
JOIN items i ON i.id = s.item_id
JOIN item_categories ic ON ic.id = i.category_id
WHERE sd.voided_at IS NULL AND ic.tracks_inventory
UNION ALL
SELECT 'stocktake', ia.spec_id, CASE WHEN ic.split_inventory_by_supplier THEN ia.partner_id END,
  ia.partner_id, NULL, (ia.occurred_at AT TIME ZONE 'Asia/Tokyo')::date, ia.created_at, NULL, NULL, NULL,
  ia.quantity_delta, NULL, false, ia.memo, ia.id, ia.reason, ia.quantity_before, ia.quantity_after, NULL, NULL
FROM inventory_adjustments ia
JOIN specs s ON s.id = ia.spec_id
JOIN items i ON i.id = s.item_id
JOIN item_categories ic ON ic.id = i.category_id
WHERE ic.tracks_inventory`);

/**
 * 在庫: 規格×仕入先ごとの動きの合計。
 * 数えない販売の行（excluded）は、作り直す前の式が行ごと外していたので、合計にも入れない（0 の残の行が新しく出ないように）
 */
export const inventoryBalances = pgView("inventory_balances", {
  specId: uuid("spec_id").notNull(),
  partnerId: uuid("partner_id"),
  quantity: qty("quantity").notNull(),
}).with({ securityInvoker: true }).as(sql`
SELECT spec_id, partner_id, sum(quantity) AS quantity
FROM inventory_movements
WHERE excluded IS NULL OR kind <> 'sales'
GROUP BY spec_id, partner_id`);

/**
 * 付帯数量の動き: 明細（調整）ごとに 1 行（紐づけごとに割らない）。キーは在庫と同じ（販売は販売明細の規格と、sort_order が一番小さい紐づけの仕入の明細の仕入先。無ければ source_partner_id）。
 * 仕入の付帯は確定で 0。販売の付帯は最初の紐づけの明細が確定していないときだけ引く。紐づけが無ければ、重量清算の区分は引かない
 */
export const inventoryMovementAuxiliaries = pgView("inventory_movement_auxiliaries", {
  kind: text("kind", { enum: ["purchase", "harvest", "sales", "stocktake"] }).notNull(),
  lineId: uuid("line_id"),
  adjustmentId: uuid("adjustment_id"),
  specId: uuid("spec_id").notNull(),
  partnerId: uuid("partner_id"),
  auxiliaryQuantityTypeId: uuid("auxiliary_quantity_type_id").notNull(),
  name: text("name").notNull(),
  unitName: text("unit_name").notNull(),
  quantity: qty("quantity").notNull(),
  excluded: text("excluded", { enum: ["fixed", "unallocated"] }),
}).with({ securityInvoker: true }).as(sql`
SELECT pd.kind::text AS kind, pl.id AS line_id, NULL::uuid AS adjustment_id, pl.spec_id,
  CASE WHEN ic.split_inventory_by_supplier THEN pl.partner_id END AS partner_id,
  a.auxiliary_quantity_type_id, a.name, a.unit_name,
  CASE WHEN pl.fixed_at IS NULL THEN a.quantity ELSE 0 END AS quantity,
  CASE WHEN pl.fixed_at IS NOT NULL THEN 'fixed' END AS excluded
FROM purchase_line_auxiliaries a
JOIN purchase_lines pl ON pl.id = a.line_id
JOIN purchase_documents pd ON pd.id = pl.document_id
JOIN specs s ON s.id = pl.spec_id
JOIN items i ON i.id = s.item_id
JOIN item_categories ic ON ic.id = i.category_id
WHERE pd.voided_at IS NULL AND ic.tracks_inventory AND a.quantity <> 0
UNION ALL
SELECT 'sales', sl.id, NULL, sl.spec_id,
  CASE WHEN ic.split_inventory_by_supplier THEN COALESCE(f.partner_id, sl.source_partner_id) END,
  a.auxiliary_quantity_type_id, a.name, a.unit_name,
  CASE WHEN f.line_id IS NULL AND ic.pricing_mode = 'weight_settlement' THEN 0 WHEN f.fixed_at IS NOT NULL THEN 0 ELSE -a.quantity END,
  CASE WHEN f.line_id IS NULL AND ic.pricing_mode = 'weight_settlement' THEN 'unallocated' WHEN f.fixed_at IS NOT NULL THEN 'fixed' END
FROM sales_line_auxiliaries a
JOIN sales_lines sl ON sl.id = a.line_id
JOIN sales_documents sd ON sd.id = sl.document_id
JOIN specs s ON s.id = sl.spec_id
JOIN items i ON i.id = s.item_id
JOIN item_categories ic ON ic.id = i.category_id
-- 最初の紐づけ（sort_order が一番小さい）の仕入の明細
LEFT JOIN LATERAL (
  SELECT pl2.id AS line_id, pl2.partner_id, pl2.fixed_at
  FROM sales_line_allocations al JOIN purchase_lines pl2 ON pl2.id = al.purchase_line_id
  WHERE al.sales_line_id = sl.id ORDER BY al.sort_order LIMIT 1
) f ON true
WHERE sd.voided_at IS NULL AND ic.tracks_inventory AND a.quantity <> 0
UNION ALL
SELECT 'stocktake', NULL, ia.id, ia.spec_id, CASE WHEN ic.split_inventory_by_supplier THEN ia.partner_id END,
  a.auxiliary_quantity_type_id, a.name, a.unit_name, a.delta, NULL
FROM inventory_adjustment_auxiliaries a
JOIN inventory_adjustments ia ON ia.id = a.adjustment_id
JOIN specs s ON s.id = ia.spec_id
JOIN items i ON i.id = s.item_id
JOIN item_categories ic ON ic.id = i.category_id
WHERE ic.tracks_inventory AND a.delta <> 0`);

/** 付帯数量の残: 在庫と同じキー×付帯数量区分の動きの合計。0 の行は出さない。名称と単位は数える行の max（作り直す前と同じ） */
export const inventoryBalanceAuxiliaries = pgView("inventory_balance_auxiliaries", {
  specId: uuid("spec_id").notNull(),
  partnerId: uuid("partner_id"),
  auxiliaryQuantityTypeId: uuid("auxiliary_quantity_type_id").notNull(),
  name: text("name").notNull(),
  unitName: text("unit_name").notNull(),
  quantity: qty("quantity").notNull(),
}).with({ securityInvoker: true }).as(sql`
SELECT spec_id, partner_id, auxiliary_quantity_type_id,
  max(name) FILTER (WHERE excluded IS NULL) AS name, max(unit_name) FILTER (WHERE excluded IS NULL) AS unit_name,
  sum(quantity) AS quantity
FROM inventory_movement_auxiliaries
GROUP BY spec_id, partner_id, auxiliary_quantity_type_id
HAVING sum(quantity) <> 0`);

/** 相殺ごとの今の額（世代番号がいちばん大きい行） */
export const offsetAmounts = pgView("offset_amounts", {
  offsetId: uuid("offset_id").notNull(),
  generation: integer("generation").notNull(),
  amount: integer("amount").notNull(),
  memo: text("memo"),
  offsetDate: date("offset_date").notNull(),
}).with({ securityInvoker: true }).as(sql`
SELECT DISTINCT ON (offset_id) offset_id, generation, amount, memo, offset_date
FROM offset_generations
ORDER BY offset_id, generation DESC`);

/** 取消していない入金／出金 1 件ごとの請求充当・返金充当と、未充当（旧 MV の claim・refund_src・refund_dst・cash_kind の 1 行分） */
export const cashEntryBalances = pgView("cash_entry_balances", {
  cashEntryId: uuid("cash_entry_id").notNull(),
  side: settlementSide("side").notNull(),
  partnerId: uuid("partner_id").notNull(),
  amount: integer("amount").notNull(),
  /** 請求・支払への充当の合計 */
  allocatedAmount: integer("allocated_amount").notNull(),
  /** この TX を元にした返金充当の合計 */
  refundSourceAmount: integer("refund_source_amount").notNull(),
  /** この返金 TX に付いた返金充当の合計 */
  refundTargetAmount: integer("refund_target_amount").notNull(),
  /** 正の TX: 額 − 請求充当 − 返金充当。負の TX は 0 */
  unallocatedAmount: integer("unallocated_amount").notNull(),
  /** 負の TX: 返金充当でリンクされていない額（0 未満は 0）。正の TX は 0 */
  unlinkedRefundAmount: integer("unlinked_refund_amount").notNull(),
}).with({ securityInvoker: true }).as(sql`
WITH claim AS (
  SELECT cash_entry_id, sum(amount)::integer AS amt FROM cash_allocations WHERE NOT cancelled GROUP BY cash_entry_id
), refund_src AS (
  SELECT source_entry_id, sum(amount)::integer AS amt FROM cash_refund_allocations WHERE NOT cancelled GROUP BY source_entry_id
), refund_dst AS (
  SELECT refund_entry_id, sum(amount)::integer AS amt FROM cash_refund_allocations WHERE NOT cancelled GROUP BY refund_entry_id
)
SELECT e.id AS cash_entry_id, e.side, e.partner_id, e.amount,
  COALESCE(c.amt, 0) AS allocated_amount,
  COALESCE(rs.amt, 0) AS refund_source_amount,
  COALESCE(rd.amt, 0) AS refund_target_amount,
  CASE WHEN e.amount > 0 THEN e.amount - COALESCE(c.amt, 0) - COALESCE(rs.amt, 0) ELSE 0 END AS unallocated_amount,
  CASE WHEN e.amount < 0 THEN GREATEST(0, -e.amount - COALESCE(rd.amt, 0)) ELSE 0 END AS unlinked_refund_amount
FROM cash_entries e
LEFT JOIN claim c ON c.cash_entry_id = e.id
LEFT JOIN refund_src rs ON rs.source_entry_id = e.id
LEFT JOIN refund_dst rd ON rd.refund_entry_id = e.id
WHERE NOT e.cancelled`);

/** 取引先ごとの集計（旧 mv_partner_activity_summaries と同じ列）。自社と利用停止は出さない */
export const partnerActivitySummaries = pgView("partner_activity_summaries", {
  partnerId: uuid("partner_id").notNull(),
  partnerName: text("partner_name").notNull(),
  isSupplier: boolean("is_supplier").notNull(),
  isCustomer: boolean("is_customer").notNull(),
  receivableOpen: integer("receivable_open").notNull(),
  payableOpen: integer("payable_open").notNull(),
  unassignedReceivableTaxExcluded: integer("unassigned_receivable_tax_excluded").notNull(),
  unassignedReceivableTaxIncluded: integer("unassigned_receivable_tax_included").notNull(),
  unassignedPayableTaxExcluded: integer("unassigned_payable_tax_excluded").notNull(),
  unassignedPayableTaxIncluded: integer("unassigned_payable_tax_included").notNull(),
  /** 未充当入金 */
  depositBalance: integer("deposit_balance").notNull(),
  /** 未充当出金 */
  prepaidBalance: integer("prepaid_balance").notNull(),
  purchaseCount: integer("purchase_count").notNull(),
  /** 支払総額（金額が未確定の支払を除く） */
  payableTargetTotal: integer("payable_target_total").notNull(),
  salesCount: integer("sales_count").notNull(),
  receivableTargetTotal: integer("receivable_target_total").notNull(),
}).with({ securityInvoker: true }).as(sql`
WITH units AS (
  SELECT u.partner_id, u.side,
    sum(GREATEST(0, u.target_amount - u.allocated_total))::integer AS open_amt,
    sum(CASE
      WHEN u.side = 'payable' AND EXISTS (
        SELECT 1 FROM purchase_documents pd JOIN purchase_lines pl ON pl.document_id = pd.id
        WHERE pd.settlement_unit_id = u.id AND pd.voided_at IS NULL AND pd.kind = 'purchase' AND pl.quantity IS NULL
      ) THEN 0
      ELSE u.target_amount
    END)::integer AS target_amt
  FROM settlement_units u
  WHERE u.voided_at IS NULL
  GROUP BY u.partner_id, u.side
), purchases AS (
  SELECT d.partner_id,
    count(DISTINCT d.id)::integer AS purchase_count,
    COALESCE(sum(pl.line_amount) FILTER (WHERE d.settlement_unit_id IS NULL AND pl.unit_price_tax_mode = 'exclusive'), 0)::integer AS ex,
    COALESCE(sum(pl.line_amount) FILTER (WHERE d.settlement_unit_id IS NULL AND pl.unit_price_tax_mode = 'inclusive'), 0)::integer AS inc
  FROM purchase_documents d
  LEFT JOIN purchase_lines pl ON pl.document_id = d.id
  WHERE d.voided_at IS NULL AND d.kind = 'purchase' AND d.partner_id IS NOT NULL
  GROUP BY d.partner_id
), sales AS (
  SELECT d.customer_id AS partner_id,
    count(DISTINCT d.id)::integer AS sales_count,
    COALESCE(sum(sl.line_amount) FILTER (WHERE d.settlement_unit_id IS NULL AND sl.unit_price_tax_mode = 'exclusive'), 0)::integer AS ex,
    COALESCE(sum(sl.line_amount) FILTER (WHERE d.settlement_unit_id IS NULL AND sl.unit_price_tax_mode = 'inclusive'), 0)::integer AS inc
  FROM sales_documents d
  LEFT JOIN sales_lines sl ON sl.document_id = d.id
  WHERE d.voided_at IS NULL
  GROUP BY d.customer_id
), cash_kind AS (
  SELECT partner_id, side,
    sum(amount)::integer AS tx_total,
    sum(allocated_amount)::integer AS claim_total,
    sum(unallocated_amount)::integer AS from_entries,
    sum(unlinked_refund_amount)::integer AS unlinked
  FROM cash_entry_balances
  GROUP BY partner_id, side
), balances AS (
  -- 未リンクの返金があれば「符号付き合計 − 請求充当」（Q-068）
  SELECT partner_id, side, CASE WHEN unlinked > 0 THEN tx_total - claim_total ELSE from_entries END AS balance
  FROM cash_kind
)
SELECT p.id AS partner_id, p.name AS partner_name, p.is_supplier, p.is_customer,
  COALESCE(ur.open_amt, 0) AS receivable_open,
  COALESCE(up.open_amt, 0) AS payable_open,
  COALESCE(s.ex, 0) AS unassigned_receivable_tax_excluded,
  COALESCE(s.inc, 0) AS unassigned_receivable_tax_included,
  COALESCE(pr.ex, 0) AS unassigned_payable_tax_excluded,
  COALESCE(pr.inc, 0) AS unassigned_payable_tax_included,
  COALESCE(br.balance, 0) AS deposit_balance,
  COALESCE(bd.balance, 0) AS prepaid_balance,
  COALESCE(pr.purchase_count, 0) AS purchase_count,
  COALESCE(up.target_amt, 0) AS payable_target_total,
  COALESCE(s.sales_count, 0) AS sales_count,
  COALESCE(ur.target_amt, 0) AS receivable_target_total
FROM partners p
LEFT JOIN units ur ON ur.partner_id = p.id AND ur.side = 'receivable'
LEFT JOIN units up ON up.partner_id = p.id AND up.side = 'payable'
LEFT JOIN purchases pr ON pr.partner_id = p.id
LEFT JOIN sales s ON s.partner_id = p.id
LEFT JOIN balances br ON br.partner_id = p.id AND br.side = 'receivable'
LEFT JOIN balances bd ON bd.partner_id = p.id AND bd.side = 'payable'
WHERE NOT p.is_system_company AND NOT p.is_suspended`);

/** 暦日×（仕入＋収穫／販売）の件数と、外税・内税それぞれの明細の合計。旧 amount_total は外税の列にあたる */
export const documentDailyTotals = pgView("document_daily_totals", {
  bizDate: date("biz_date").notNull(),
  stream: text("stream", { enum: ["purchase", "sales"] }).notNull(),
  docCount: integer("doc_count").notNull(),
  amountTaxExcluded: integer("amount_tax_excluded").notNull(),
  amountTaxIncluded: integer("amount_tax_included").notNull(),
}).with({ securityInvoker: true }).as(sql`
WITH docs AS (
  SELECT d.purchase_date AS biz_date, 'purchase'::text AS stream,
    sum(l.line_amount) FILTER (WHERE l.unit_price_tax_mode = 'exclusive') AS ex,
    sum(l.line_amount) FILTER (WHERE l.unit_price_tax_mode = 'inclusive') AS inc
  FROM purchase_documents d
  LEFT JOIN purchase_lines l ON l.document_id = d.id
  WHERE d.voided_at IS NULL
  GROUP BY d.id
  UNION ALL
  SELECT d.sales_date, 'sales',
    sum(l.line_amount) FILTER (WHERE l.unit_price_tax_mode = 'exclusive'),
    sum(l.line_amount) FILTER (WHERE l.unit_price_tax_mode = 'inclusive')
  FROM sales_documents d
  LEFT JOIN sales_lines l ON l.document_id = d.id
  WHERE d.voided_at IS NULL
  GROUP BY d.id
)
SELECT biz_date, stream, count(*)::integer AS doc_count,
  COALESCE(sum(ex), 0)::integer AS amount_tax_excluded,
  COALESCE(sum(inc), 0)::integer AS amount_tax_included
FROM docs
GROUP BY biz_date, stream`);
