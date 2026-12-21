-- 手で足した: inventory_balances は inventory_movements に依存するので先に落とし、最後に同じ式で作り直す（F-042）
DROP VIEW "public"."inventory_balances";--> statement-breakpoint
DROP VIEW "public"."inventory_movements";--> statement-breakpoint
CREATE VIEW "public"."inventory_movements" WITH (security_invoker = true) AS (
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
WHERE ic.tracks_inventory);--> statement-breakpoint
CREATE VIEW "public"."inventory_balances" WITH (security_invoker = true) AS (
SELECT spec_id, partner_id, sum(quantity) AS quantity
FROM inventory_movements
WHERE excluded IS NULL OR kind <> 'sales'
GROUP BY spec_id, partner_id);