DROP VIEW "public"."inventory_balance_auxiliaries";--> statement-breakpoint
DROP VIEW "public"."inventory_balances";--> statement-breakpoint
CREATE VIEW "public"."inventory_movement_auxiliaries" WITH (security_invoker = true) AS (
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
WHERE ic.tracks_inventory AND a.delta <> 0);--> statement-breakpoint
CREATE VIEW "public"."inventory_movements" WITH (security_invoker = true) AS (
SELECT pd.kind::text AS kind, pl.spec_id, CASE WHEN ic.split_inventory_by_supplier THEN pl.partner_id END AS partner_id,
  pl.partner_id AS source_partner_id, NULL::uuid AS customer_id, pd.purchase_date AS biz_date, pd.created_at,
  pd.id AS document_id, pd.document_number, pl.id AS line_id,
  CASE WHEN ic.pricing_mode = 'weight_settlement' THEN CASE WHEN pl.fixed_at IS NULL THEN COALESCE(pl.gross_quantity, 0) ELSE 0 END ELSE COALESCE(pl.quantity, 0) END AS quantity,
  CASE WHEN ic.pricing_mode = 'weight_settlement' AND pl.fixed_at IS NOT NULL THEN 'fixed' END AS excluded,
  ic.pricing_mode = 'weight_settlement' AND pl.quantity IS NULL AS settled_pending,
  pl.memo, NULL::uuid AS adjustment_id, NULL::adjustment_reason AS reason,
  NULL::numeric(18, 4) AS quantity_before, NULL::numeric(18, 4) AS quantity_after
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
  false, sl.memo, NULL, NULL, NULL, NULL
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
  false, sl.memo, NULL, NULL, NULL, NULL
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
  ia.quantity_delta, NULL, false, ia.memo, ia.id, ia.reason, ia.quantity_before, ia.quantity_after
FROM inventory_adjustments ia
JOIN specs s ON s.id = ia.spec_id
JOIN items i ON i.id = s.item_id
JOIN item_categories ic ON ic.id = i.category_id
WHERE ic.tracks_inventory);--> statement-breakpoint
CREATE VIEW "public"."inventory_balance_auxiliaries" WITH (security_invoker = true) AS (
SELECT spec_id, partner_id, auxiliary_quantity_type_id,
  max(name) FILTER (WHERE excluded IS NULL) AS name, max(unit_name) FILTER (WHERE excluded IS NULL) AS unit_name,
  sum(quantity) AS quantity
FROM inventory_movement_auxiliaries
GROUP BY spec_id, partner_id, auxiliary_quantity_type_id
HAVING sum(quantity) <> 0);--> statement-breakpoint
CREATE VIEW "public"."inventory_balances" WITH (security_invoker = true) AS (
SELECT spec_id, partner_id, sum(quantity) AS quantity
FROM inventory_movements
WHERE excluded IS NULL OR kind <> 'sales'
GROUP BY spec_id, partner_id);