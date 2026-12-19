// 責務: 販売の伝票 4 表（設計 §4.3）と受注。仕入と同じ形
import { sql } from "drizzle-orm";
import {
  check,
  date,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";

import { roundingMethod, shippingStatus, unitPriceTaxMode, versionChange } from "./enums";
import { auxiliaryQuantityTypes, itemCategories, partners, specs, surchargeTypes, taxCategories } from "./masters";
import { purchaseLines } from "./purchases";
import { settlementUnits } from "./settlements";
import { auditColumns, fk } from "./system";

const id = () => uuid("id").primaryKey().defaultRandom();
const qty = (name: string) => numeric(name, { precision: 18, scale: 4 });

export const salesDocuments = pgTable(
  "sales_documents",
  {
    id: id(),
    documentNumber: text("document_number").notNull(),
    salesDate: date("sales_date").notNull(),
    customerId: uuid("customer_id").notNull(),
    roundingMethod: roundingMethod("rounding_method").notNull(),
    shippingStatus: shippingStatus("shipping_status").notNull().default("pending"),
    memo: text("memo"),
    internalMemo: text("internal_memo"),
    settlementUnitId: uuid("settlement_unit_id"),
    voidedAt: timestamp("voided_at", { withTimezone: true }),
    version: integer("version").notNull().default(1),
    ...auditColumns(),
  },
  (t) => [
    fk("sales_documents", t.customerId, partners.id),
    fk("sales_documents", t.settlementUnitId, settlementUnits.id),
    unique("sales_documents_document_number_key").on(t.documentNumber),
    index("sales_documents_sales_date_idx")
      .on(t.salesDate)
      .where(sql`${t.voidedAt} IS NULL`),
    index("sales_documents_customer_id_sales_date_idx").on(t.customerId, t.salesDate),
    index("sales_documents_settlement_unit_id_idx").on(t.settlementUnitId),
    index("sales_documents_unshipped_idx")
      .on(t.salesDate)
      .where(sql`${t.shippingStatus} = 'pending' AND ${t.voidedAt} IS NULL`),
    index("sales_documents_unsettled_idx")
      .on(t.customerId)
      .where(sql`${t.settlementUnitId} IS NULL AND ${t.voidedAt} IS NULL`),
  ],
);

export const salesLines = pgTable(
  "sales_lines",
  {
    id: id(),
    documentId: uuid("document_id").notNull(),
    lineNo: integer("line_no").notNull(),
    specId: uuid("spec_id").notNull(),
    sourcePartnerId: uuid("source_partner_id"),
    quantity: qty("quantity").notNull(),
    unitPrice: qty("unit_price").notNull(),
    unitPriceTaxMode: unitPriceTaxMode("unit_price_tax_mode").notNull(),
    taxCategoryId: uuid("tax_category_id").notNull(),
    surchargeTypeId: uuid("surcharge_type_id"),
    surchargeName: text("surcharge_name"),
    surchargeUnitPrice: integer("surcharge_unit_price"),
    lineAmount: integer("line_amount").notNull(),
    memo: text("memo"),
    internalMemo: text("internal_memo"),
  },
  (t) => [
    fk("sales_lines", t.documentId, salesDocuments.id, "cascade"),
    fk("sales_lines", t.specId, specs.id),
    fk("sales_lines", t.sourcePartnerId, partners.id),
    fk("sales_lines", t.taxCategoryId, taxCategories.id),
    fk("sales_lines", t.surchargeTypeId, surchargeTypes.id),
    unique("sales_lines_document_id_line_no_key").on(t.documentId, t.lineNo),
    index("sales_lines_spec_id_source_partner_id_idx").on(t.specId, t.sourcePartnerId),
    index("sales_lines_source_partner_id_idx").on(t.sourcePartnerId),
    index("sales_lines_tax_category_id_idx").on(t.taxCategoryId),
    index("sales_lines_surcharge_type_id_idx").on(t.surchargeTypeId),
    check("sales_lines_quantity_check", sql`${t.quantity} <> 0`),
    // 加算の 3 列は全部 NULL か、全部そろっている
    check(
      "sales_lines_surcharge_check",
      sql`(${t.surchargeTypeId} IS NULL) = (${t.surchargeName} IS NULL) AND (${t.surchargeTypeId} IS NULL) = (${t.surchargeUnitPrice} IS NULL)`,
    ),
  ],
);

export const salesLineAuxiliaries = pgTable(
  "sales_line_auxiliaries",
  {
    id: id(),
    lineId: uuid("line_id").notNull(),
    auxiliaryQuantityTypeId: uuid("auxiliary_quantity_type_id").notNull(),
    name: text("name").notNull(),
    unitName: text("unit_name").notNull(),
    quantity: qty("quantity").notNull(),
  },
  (t) => [
    fk("sales_line_auxiliaries", t.lineId, salesLines.id, "cascade"),
    fk("sales_line_auxiliaries", t.auxiliaryQuantityTypeId, auxiliaryQuantityTypes.id),
    unique("sales_line_auxiliaries_line_id_type_id_key").on(t.lineId, t.auxiliaryQuantityTypeId),
    index("sales_line_auxiliaries_auxiliary_quantity_type_id_idx").on(t.auxiliaryQuantityTypeId),
  ],
);

/** 販売明細と仕入明細の紐づけ（設計 §6）。1 明細に複数の仕入から、kg を分けて引き当てる */
export const salesLineAllocations = pgTable(
  "sales_line_allocations",
  {
    id: id(),
    salesLineId: uuid("sales_line_id").notNull(),
    purchaseLineId: uuid("purchase_line_id").notNull(),
    quantity: qty("quantity").notNull(),
    sortOrder: integer("sort_order").notNull(),
  },
  (t) => [
    fk("sales_line_allocations", t.salesLineId, salesLines.id, "cascade"),
    fk("sales_line_allocations", t.purchaseLineId, purchaseLines.id),
    unique("sales_line_allocations_sales_line_id_purchase_line_id_key").on(t.salesLineId, t.purchaseLineId),
    index("sales_line_allocations_purchase_line_id_idx").on(t.purchaseLineId),
    check("sales_line_allocations_quantity_check", sql`${t.quantity} > 0`),
  ],
);

/** 受注（販売の下書き。設計 2026-12-20-sales-orders §4.6）。在庫・売掛には入らず、単価も版も持たない。品目は規格から決まる */
export const salesOrders = pgTable(
  "sales_orders",
  {
    id: id(),
    partnerId: uuid("partner_id").notNull(),
    categoryId: uuid("category_id").notNull(),
    specId: uuid("spec_id").notNull(),
    quantity: qty("quantity"),
    dueDate: date("due_date"),
    memo: text("memo"),
    completedSalesDocumentId: uuid("completed_sales_document_id"),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    ...auditColumns(),
  },
  (t) => [
    fk("sales_orders", t.partnerId, partners.id),
    fk("sales_orders", t.categoryId, itemCategories.id),
    fk("sales_orders", t.specId, specs.id),
    fk("sales_orders", t.completedSalesDocumentId, salesDocuments.id),
    check("sales_orders_completed_check", sql`(${t.completedSalesDocumentId} IS NULL) = (${t.completedAt} IS NULL)`),
    check("sales_orders_quantity_check", sql`${t.quantity} > 0`),
    // ボード・一覧・件数は開いている受注だけ
    index("sales_orders_open_idx")
      .on(t.dueDate, t.createdAt)
      .where(sql`${t.completedSalesDocumentId} IS NULL`),
    index("sales_orders_partner_id_idx").on(t.partnerId),
    index("sales_orders_category_id_idx").on(t.categoryId),
    index("sales_orders_spec_id_idx").on(t.specId),
    index("sales_orders_completed_sales_document_id_idx").on(t.completedSalesDocumentId),
  ],
);

export const salesDocumentVersions = pgTable(
  "sales_document_versions",
  {
    id: id(),
    documentId: uuid("document_id").notNull(),
    version: integer("version").notNull(),
    change: versionChange("change").notNull(),
    snapshot: jsonb("snapshot").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid("created_by"),
  },
  (t) => [
    fk("sales_document_versions", t.documentId, salesDocuments.id),
    unique("sales_document_versions_document_id_version_key").on(t.documentId, t.version),
  ],
);
