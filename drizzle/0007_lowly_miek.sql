CREATE TABLE "sales_line_allocations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"sales_line_id" uuid NOT NULL,
	"purchase_line_id" uuid NOT NULL,
	"quantity" numeric(18, 4) NOT NULL,
	"sort_order" integer NOT NULL,
	CONSTRAINT "sales_line_allocations_sales_line_id_purchase_line_id_key" UNIQUE("sales_line_id","purchase_line_id"),
	CONSTRAINT "sales_line_allocations_quantity_check" CHECK ("sales_line_allocations"."quantity" > 0)
);
--> statement-breakpoint
DROP VIEW "public"."inventory_balance_auxiliaries";--> statement-breakpoint
DROP VIEW "public"."inventory_balances";--> statement-breakpoint
ALTER TABLE "sales_line_allocations" ADD CONSTRAINT "sales_line_allocations_sales_line_id_fkey" FOREIGN KEY ("sales_line_id") REFERENCES "public"."sales_lines"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_line_allocations" ADD CONSTRAINT "sales_line_allocations_purchase_line_id_fkey" FOREIGN KEY ("purchase_line_id") REFERENCES "public"."purchase_lines"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "sales_line_allocations_purchase_line_id_idx" ON "sales_line_allocations" USING btree ("purchase_line_id");--> statement-breakpoint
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
  WHERE pd.voided_at IS NULL AND ic.tracks_inventory AND a.quantity <> 0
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
  SELECT pl.spec_id, CASE WHEN ic.split_inventory_by_supplier THEN pl.partner_id END AS partner_id, pl.inbound_quantity AS quantity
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
  WHERE sd.voided_at IS NULL AND ic.tracks_inventory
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