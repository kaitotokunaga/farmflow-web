// 責務: 仕入・販売の今の状態・明細・付帯・版と、棚卸とその付帯を legacy から public へ移す（設計 §6.1〜6.3）
// 伝票は settlement_unit_id で請求／支払を指すので、copySettlements の後に流す
import type { Db } from "@/platform/db/client";

import { LEGACY_ENUMS as E, enumCase, ensureEnumError, runAll } from "./legacy-enum";

// 旧の 1 リビジョンを新の列に直した行。列名は新の $inferSelect と同じ camelCase。rev・latest・revAt は移すときだけ使う
const PURCHASE_HEADERS = `
  SELECT d.id, ${enumCase("d.kind", E.purchaseKind, "purchase_kind", "purchase_documents.kind")} AS "kind",
    d.document_number AS "documentNumber", r.purchase_date AS "purchaseDate", r.delivery_date AS "deliveryDate",
    r.default_partner_id AS "partnerId",
    ${enumCase("r.rounding_method", E.roundingMethod, "rounding_method", "purchase_document_revisions.rounding_method")} AS "roundingMethod",
    r.invoice_registration_confirmed AS "invoiceRegistrationConfirmed", r.memo, r.internal_memo AS "internalMemo",
    d.current_settlement_unit_id AS "settlementUnitId", CASE WHEN r.is_void THEN r.created_at END AS "voidedAt",
    r.revision_number AS "version", r.id AS rev, r.is_latest AS latest, r.created_at AS "revAt", d.created_at AS "docAt"
  FROM legacy.purchase_documents d JOIN legacy.purchase_document_revisions r ON r.document_id = d.id`;

// 旧の未確定（区分が重量清算かつ quantity = 0。仕入区分＝仕入のときだけ）は quantity と line_amount を NULL にする
const PURCHASE_LINES = `
  SELECT l.id, r.document_id AS "documentId", l.sort_order + 1 AS "lineNo", l.spec_id AS "specId",
    l.partner_id AS "partnerId", l.gross_quantity AS "grossQuantity", l.inbound_quantity AS "inboundQuantity",
    CASE WHEN u.unconfirmed THEN NULL ELSE l.quantity END AS "quantity", l.unit_price::numeric(18,4) AS "unitPrice",
    ${enumCase("l.unit_price_tax_mode", E.unitPriceTaxMode, "unit_price_tax_mode", "purchase_lines.unit_price_tax_mode")} AS "unitPriceTaxMode",
    l.applied_unit_price_id AS "appliedUnitPriceId", l.tax_category_id AS "taxCategoryId",
    CASE WHEN u.unconfirmed THEN NULL ELSE l.line_amount END AS "lineAmount", l.memo, l.internal_memo AS "internalMemo",
    l.revision_id AS rev, r.is_latest AS latest
  FROM legacy.purchase_lines l
  JOIN legacy.purchase_document_revisions r ON r.id = l.revision_id
  JOIN legacy.purchase_documents d ON d.id = r.document_id
  JOIN legacy.specs s ON s.id = l.spec_id
  JOIN legacy.items i ON i.id = s.item_id
  JOIN legacy.item_categories c ON c.id = i.category_id
  CROSS JOIN LATERAL (SELECT d.kind = 0 AND c.purchase_pricing_mode = 1 AND l.quantity = 0 AS unconfirmed) u`;

const SALES_HEADERS = `
  SELECT d.id, d.document_number AS "documentNumber", r.sales_date AS "salesDate", r.customer_id AS "customerId",
    ${enumCase("r.rounding_method", E.roundingMethod, "rounding_method", "sales_document_revisions.rounding_method")} AS "roundingMethod",
    ${enumCase("r.shipping_status", E.shippingStatus, "shipping_status", "sales_document_revisions.shipping_status")} AS "shippingStatus",
    r.memo, r.internal_memo AS "internalMemo", d.current_settlement_unit_id AS "settlementUnitId",
    CASE WHEN r.is_void THEN r.created_at END AS "voidedAt", r.revision_number AS "version",
    r.id AS rev, r.is_latest AS latest, r.created_at AS "revAt", d.created_at AS "docAt"
  FROM legacy.sales_documents d JOIN legacy.sales_document_revisions r ON r.document_id = d.id`;

// 加算を当てない行（apply_surcharge = false）は加算の 3 列を NULL にする
const SALES_LINES = `
  SELECT l.id, r.document_id AS "documentId", l.sort_order + 1 AS "lineNo", l.spec_id AS "specId",
    l.source_partner_id AS "sourcePartnerId", l.quantity, l.unit_price::numeric(18,4) AS "unitPrice",
    ${enumCase("l.unit_price_tax_mode", E.unitPriceTaxMode, "unit_price_tax_mode", "sales_lines.unit_price_tax_mode")} AS "unitPriceTaxMode",
    l.applied_unit_price_id AS "appliedUnitPriceId", l.tax_category_id AS "taxCategoryId",
    CASE WHEN l.apply_surcharge THEN l.applied_surcharge_type_id END AS "surchargeTypeId",
    CASE WHEN l.apply_surcharge THEN l.surcharge_name_snapshot END AS "surchargeName",
    CASE WHEN l.apply_surcharge THEN l.surcharge_unit_price END AS "surchargeUnitPrice",
    l.line_amount AS "lineAmount", l.memo, l.internal_memo AS "internalMemo",
    l.revision_id AS rev, r.is_latest AS latest
  FROM legacy.sales_lines l JOIN legacy.sales_document_revisions r ON r.id = l.revision_id`;

const auxiliaries = (table: string) => `
  SELECT a.id, a.line_id AS "lineId", a.auxiliary_quantity_type_id AS "auxiliaryQuantityTypeId",
    a.name_snapshot AS "name", a.unit_name_snapshot AS "unitName", a.quantity
  FROM legacy.${table} a`;

/** 時刻は JavaScript の toISOString と同じ形（UTC、ミリ秒、Z） */
const iso = (expr: string) => `to_char(${expr} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`;
/** 十進数は文字列にする（設計 §3.9） */
const decimals = (alias: string, cols: string[]) => cols.map((c) => `'${c}', ${alias}."${c}"::text`).join(", ");

/** 版の行（設計 §6.3）。snapshot はヘッダ・明細・付帯の入れ子で format 1（§3.9） */
function versionsSql(table: string, headers: string, lines: string, aux: string, lineDecimals: string[]): string {
  const auxJson = `coalesce((SELECT jsonb_agg((to_jsonb(a) - 'quantity') || jsonb_build_object('quantity', a.quantity::text)
      ORDER BY a.id) FROM (${aux}) a WHERE a."lineId" = l.id), '[]'::jsonb)`;
  const linesJson = `coalesce((SELECT jsonb_agg((to_jsonb(l) - 'rev' - 'latest')
      || jsonb_build_object(${decimals("l", lineDecimals)}, 'auxiliaries', ${auxJson}) ORDER BY l."lineNo")
    FROM (${lines}) l WHERE l.rev = h.rev), '[]'::jsonb)`;
  return `INSERT INTO ${table} (id, document_id, version, change, snapshot, created_at)
    SELECT h.rev, h.id, h."version",
      (CASE WHEN h."version" = 1 THEN 'created' WHEN h."voidedAt" IS NOT NULL THEN 'voided' ELSE 'updated' END)::version_change,
      jsonb_build_object('format', 1)
        || (to_jsonb(h) - 'rev' - 'latest' - 'revAt' - 'docAt')
        || jsonb_build_object('voidedAt', ${iso('h."voidedAt"')}, 'lines', ${linesJson}),
      h."revAt"
    FROM (${headers}) h`;
}

export async function copyDocuments(tx: Db): Promise<void> {
  await ensureEnumError(tx);
  await runAll(tx, [
    // 今の状態は is_latest のリビジョン。version は revision_number、updated_at は最新のリビジョンの created_at
    `INSERT INTO purchase_documents (id, kind, document_number, purchase_date, delivery_date, partner_id, rounding_method,
       invoice_registration_confirmed, memo, internal_memo, settlement_unit_id, voided_at, version, created_at, updated_at)
     SELECT id, "kind", "documentNumber", "purchaseDate", "deliveryDate", "partnerId", "roundingMethod",
       "invoiceRegistrationConfirmed", memo, "internalMemo", "settlementUnitId", "voidedAt", "version", "docAt", "revAt"
     FROM (${PURCHASE_HEADERS}) h WHERE latest`,
    `INSERT INTO purchase_lines (id, document_id, line_no, spec_id, partner_id, gross_quantity, inbound_quantity, quantity,
       unit_price, unit_price_tax_mode, applied_unit_price_id, tax_category_id, line_amount, memo, internal_memo)
     SELECT id, "documentId", "lineNo", "specId", "partnerId", "grossQuantity", "inboundQuantity", "quantity", "unitPrice",
       "unitPriceTaxMode", "appliedUnitPriceId", "taxCategoryId", "lineAmount", memo, "internalMemo"
     FROM (${PURCHASE_LINES}) l WHERE latest`,
    `INSERT INTO purchase_line_auxiliaries (id, line_id, auxiliary_quantity_type_id, name, unit_name, quantity)
     SELECT a.id, a."lineId", a."auxiliaryQuantityTypeId", a.name, a."unitName", a.quantity
     FROM (${auxiliaries("purchase_line_auxiliaries")}) a JOIN purchase_lines l ON l.id = a."lineId"`,
    versionsSql(
      "purchase_document_versions",
      PURCHASE_HEADERS,
      PURCHASE_LINES,
      auxiliaries("purchase_line_auxiliaries"),
      ["grossQuantity", "inboundQuantity", "quantity", "unitPrice"],
    ),
    `INSERT INTO sales_documents (id, document_number, sales_date, customer_id, rounding_method, shipping_status, memo,
       internal_memo, settlement_unit_id, voided_at, version, created_at, updated_at)
     SELECT id, "documentNumber", "salesDate", "customerId", "roundingMethod", "shippingStatus", memo, "internalMemo",
       "settlementUnitId", "voidedAt", "version", "docAt", "revAt"
     FROM (${SALES_HEADERS}) h WHERE latest`,
    `INSERT INTO sales_lines (id, document_id, line_no, spec_id, source_partner_id, quantity, unit_price,
       unit_price_tax_mode, applied_unit_price_id, tax_category_id, surcharge_type_id, surcharge_name,
       surcharge_unit_price, line_amount, memo, internal_memo)
     SELECT id, "documentId", "lineNo", "specId", "sourcePartnerId", quantity, "unitPrice", "unitPriceTaxMode",
       "appliedUnitPriceId", "taxCategoryId", "surchargeTypeId", "surchargeName", "surchargeUnitPrice", "lineAmount",
       memo, "internalMemo"
     FROM (${SALES_LINES}) l WHERE latest`,
    `INSERT INTO sales_line_auxiliaries (id, line_id, auxiliary_quantity_type_id, name, unit_name, quantity)
     SELECT a.id, a."lineId", a."auxiliaryQuantityTypeId", a.name, a."unitName", a.quantity
     FROM (${auxiliaries("sales_line_auxiliaries")}) a JOIN sales_lines l ON l.id = a."lineId"`,
    versionsSql("sales_document_versions", SALES_HEADERS, SALES_LINES, auxiliaries("sales_line_auxiliaries"), [
      "quantity",
      "unitPrice",
    ]),
    // 棚卸の created_at は occurred_at
    `INSERT INTO inventory_adjustments (id, spec_id, partner_id, reason, quantity_before, quantity_after, quantity_delta,
       memo, occurred_at, created_at)
     SELECT id, spec_id, partner_id,
       ${enumCase("reason", E.adjustmentReason, "adjustment_reason", "inventory_adjustments.reason")},
       quantity_before, quantity_after, quantity_delta, memo, occurred_at, occurred_at
     FROM legacy.inventory_adjustments`,
    `INSERT INTO inventory_adjustment_auxiliaries (id, adjustment_id, auxiliary_quantity_type_id, name, unit_name, before,
       after, delta)
     SELECT id, inventory_adjustment_id, auxiliary_quantity_type_id, name_snapshot, unit_name_snapshot, quantity_before,
       quantity_after, quantity_delta
     FROM legacy.inventory_adjustment_auxiliaries`,
  ]);
}
