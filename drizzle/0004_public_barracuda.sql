CREATE VIEW "public"."cash_entry_balances" WITH (security_invoker = true) AS (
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
WHERE NOT e.cancelled);--> statement-breakpoint
CREATE VIEW "public"."document_daily_totals" WITH (security_invoker = true) AS (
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
GROUP BY biz_date, stream);--> statement-breakpoint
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
  SELECT sl.spec_id, CASE WHEN ic.split_inventory_by_supplier THEN sl.source_partner_id END,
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
GROUP BY spec_id, partner_id);--> statement-breakpoint
CREATE VIEW "public"."offset_amounts" WITH (security_invoker = true) AS (
SELECT DISTINCT ON (offset_id) offset_id, generation, amount
FROM offset_generations
ORDER BY offset_id, generation DESC);--> statement-breakpoint
CREATE VIEW "public"."partner_activity_summaries" WITH (security_invoker = true) AS (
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
WHERE NOT p.is_system_company AND NOT p.is_suspended);