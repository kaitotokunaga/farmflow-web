DROP VIEW "public"."inventory_balance_auxiliaries";--> statement-breakpoint
DROP VIEW "public"."inventory_balances";--> statement-breakpoint
ALTER TABLE "item_categories" DROP CONSTRAINT "item_categories_strict_inbound_check";--> statement-breakpoint
ALTER TABLE "item_categories" DROP CONSTRAINT "item_categories_settlement_adjustment_check";--> statement-breakpoint
ALTER TABLE "purchase_lines" DROP CONSTRAINT "purchase_lines_inbound_quantity_check";--> statement-breakpoint
ALTER TABLE "item_categories" DROP COLUMN "requires_strict_inbound_quantity";--> statement-breakpoint
ALTER TABLE "purchase_lines" DROP COLUMN "inbound_quantity";--> statement-breakpoint
ALTER TABLE "purchase_lines" ADD COLUMN "fixed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "item_categories" ADD CONSTRAINT "item_categories_settlement_adjustment_check" CHECK (NOT "item_categories"."allows_settlement_adjustment" OR ("item_categories"."pricing_mode" = 'standard' AND NOT "item_categories"."tracks_inventory" AND NOT "item_categories"."split_inventory_by_supplier" AND NOT "item_categories"."allows_surcharge" AND NOT "item_categories"."allows_auxiliary_quantity" AND NOT "item_categories"."allows_own_harvest" AND NOT "item_categories"."uses_specs" AND NOT "item_categories"."print_spec_on_documents"));--> statement-breakpoint
CREATE VIEW "public"."inventory_balance_auxiliaries" WITH (security_invoker = true) AS (
WITH contrib AS (
  SELECT pl.spec_id, CASE WHEN ic.split_inventory_by_supplier THEN pl.partner_id END AS partner_id,
    a.auxiliary_quantity_type_id, a.name, a.unit_name, a.quantity
  FROM purchase_line_auxiliaries a
  JOIN purchase_lines pl ON pl.id = a.line_id
  JOIN purchase_documents pd ON pd.id = pl.document_id
  JOIN specs s ON s.id = pl.spec_id
  JOIN items i ON i.id = s.item_id
  JOIN item_categories ic ON ic.id = i.category_id
  WHERE pd.voided_at IS NULL AND ic.tracks_inventory AND a.quantity <> 0 AND pl.fixed_at IS NULL
  UNION ALL
  SELECT sl.spec_id, CASE WHEN ic.split_inventory_by_supplier THEN COALESCE(
      -- 紐づけのある明細は、sort_order が一番小さい紐づけの仕入の明細の仕入先
      (SELECT pl2.partner_id FROM sales_line_allocations al JOIN purchase_lines pl2 ON pl2.id = al.purchase_line_id
       WHERE al.sales_line_id = sl.id ORDER BY al.sort_order LIMIT 1),
      sl.source_partner_id) END,
    a.auxiliary_quantity_type_id, a.name, a.unit_name, -a.quantity
  FROM sales_line_auxiliaries a
  JOIN sales_lines sl ON sl.id = a.line_id
  JOIN sales_documents sd ON sd.id = sl.document_id
  JOIN specs s ON s.id = sl.spec_id
  JOIN items i ON i.id = s.item_id
  JOIN item_categories ic ON ic.id = i.category_id
  WHERE sd.voided_at IS NULL AND ic.tracks_inventory AND a.quantity <> 0
    -- 最初の紐づけの明細が確定していないときだけ引く。紐づけが無ければ、重量清算の区分は引かない
    AND COALESCE(
      (SELECT pl2.fixed_at IS NULL FROM sales_line_allocations al JOIN purchase_lines pl2 ON pl2.id = al.purchase_line_id
       WHERE al.sales_line_id = sl.id ORDER BY al.sort_order LIMIT 1),
      ic.pricing_mode <> 'weight_settlement')
  UNION ALL
  SELECT ia.spec_id, CASE WHEN ic.split_inventory_by_supplier THEN ia.partner_id END,
    a.auxiliary_quantity_type_id, a.name, a.unit_name, a.delta
  FROM inventory_adjustment_auxiliaries a
  JOIN inventory_adjustments ia ON ia.id = a.adjustment_id
  JOIN specs s ON s.id = ia.spec_id
  JOIN items i ON i.id = s.item_id
  JOIN item_categories ic ON ic.id = i.category_id
  WHERE ic.tracks_inventory AND a.delta <> 0
)
SELECT spec_id, partner_id, auxiliary_quantity_type_id, max(name) AS name, max(unit_name) AS unit_name, sum(quantity) AS quantity
FROM contrib
GROUP BY spec_id, partner_id, auxiliary_quantity_type_id
HAVING sum(quantity) <> 0);--> statement-breakpoint
CREATE VIEW "public"."inventory_balances" WITH (security_invoker = true) AS (
WITH contrib AS (
  SELECT pl.spec_id, CASE WHEN ic.split_inventory_by_supplier THEN pl.partner_id END AS partner_id, CASE WHEN ic.pricing_mode = 'weight_settlement' THEN CASE WHEN pl.fixed_at IS NULL THEN COALESCE(pl.gross_quantity, 0) ELSE 0 END ELSE COALESCE(pl.quantity, 0) END AS quantity
  FROM purchase_lines pl
  JOIN purchase_documents pd ON pd.id = pl.document_id
  JOIN specs s ON s.id = pl.spec_id
  JOIN items i ON i.id = s.item_id
  JOIN item_categories ic ON ic.id = i.category_id
  WHERE pd.voided_at IS NULL AND ic.tracks_inventory
  UNION ALL
  SELECT sl.spec_id, CASE WHEN ic.split_inventory_by_supplier THEN sl.source_partner_id END, -sl.quantity
  FROM sales_lines sl
  JOIN sales_documents sd ON sd.id = sl.document_id
  JOIN specs s ON s.id = sl.spec_id
  JOIN items i ON i.id = s.item_id
  JOIN item_categories ic ON ic.id = i.category_id
  WHERE sd.voided_at IS NULL AND ic.tracks_inventory
    AND ic.pricing_mode <> 'weight_settlement'
    AND NOT EXISTS (SELECT 1 FROM sales_line_allocations x WHERE x.sales_line_id = sl.id)
  UNION ALL
  -- 紐づけのある販売明細は、紐づけた仕入の明細の規格×仕入先から引く
  SELECT pl.spec_id, CASE WHEN ic.split_inventory_by_supplier THEN pl.partner_id END, -al.quantity
  FROM sales_line_allocations al
  JOIN sales_lines sl ON sl.id = al.sales_line_id
  JOIN sales_documents sd ON sd.id = sl.document_id
  JOIN purchase_lines pl ON pl.id = al.purchase_line_id
  JOIN specs s ON s.id = pl.spec_id
  JOIN items i ON i.id = s.item_id
  JOIN item_categories ic ON ic.id = i.category_id
  WHERE sd.voided_at IS NULL AND ic.tracks_inventory AND pl.fixed_at IS NULL
  UNION ALL
  SELECT ia.spec_id, CASE WHEN ic.split_inventory_by_supplier THEN ia.partner_id END, ia.quantity_delta
  FROM inventory_adjustments ia
  JOIN specs s ON s.id = ia.spec_id
  JOIN items i ON i.id = s.item_id
  JOIN item_categories ic ON ic.id = i.category_id
  WHERE ic.tracks_inventory
)
SELECT spec_id, partner_id, sum(quantity) AS quantity
FROM contrib
GROUP BY spec_id, partner_id);