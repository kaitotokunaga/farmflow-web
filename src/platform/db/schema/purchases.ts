// 責務: 仕入・収穫の伝票 4 表（設計 §4.2）と仕入の下書き。明細の子は CASCADE、版の表は RESTRICT（§3.6）
import { sql } from "drizzle-orm";
import {
  boolean,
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

import { purchaseKind, roundingMethod, unitPriceTaxMode, versionChange } from "./enums";
import { auxiliaryQuantityTypes, itemCategories, items, partners, specs, taxCategories } from "./masters";
import { settlementUnits } from "./settlements";
import { auditColumns, fk } from "./system";

const id = () => uuid("id").primaryKey().defaultRandom();
const qty = (name: string) => numeric(name, { precision: 18, scale: 4 });

export const purchaseDocuments = pgTable(
  "purchase_documents",
  {
    id: id(),
    kind: purchaseKind("kind").notNull(),
    documentNumber: text("document_number").notNull(),
    purchaseDate: date("purchase_date").notNull(),
    deliveryDate: date("delivery_date"),
    partnerId: uuid("partner_id"),
    roundingMethod: roundingMethod("rounding_method").notNull(),
    invoiceRegistrationConfirmed: boolean("invoice_registration_confirmed").notNull().default(false),
    memo: text("memo"),
    internalMemo: text("internal_memo"),
    settlementUnitId: uuid("settlement_unit_id"),
    voidedAt: timestamp("voided_at", { withTimezone: true }),
    version: integer("version").notNull().default(1),
    ...auditColumns(),
  },
  (t) => [
    fk("purchase_documents", t.partnerId, partners.id),
    fk("purchase_documents", t.settlementUnitId, settlementUnits.id),
    unique("purchase_documents_document_number_key").on(t.documentNumber),
    check("purchase_documents_harvest_settlement_check", sql`${t.kind} <> 'harvest' OR ${t.settlementUnitId} IS NULL`),
    index("purchase_documents_kind_purchase_date_idx")
      .on(t.kind, t.purchaseDate)
      .where(sql`${t.voidedAt} IS NULL`),
    index("purchase_documents_partner_id_purchase_date_idx").on(t.partnerId, t.purchaseDate),
    index("purchase_documents_settlement_unit_id_idx").on(t.settlementUnitId),
    index("purchase_documents_unsettled_idx")
      .on(t.partnerId)
      .where(sql`${t.settlementUnitId} IS NULL AND ${t.voidedAt} IS NULL AND ${t.kind} = 'purchase'`),
  ],
);

export const purchaseLines = pgTable(
  "purchase_lines",
  {
    id: id(),
    documentId: uuid("document_id").notNull(),
    lineNo: integer("line_no").notNull(),
    specId: uuid("spec_id").notNull(),
    partnerId: uuid("partner_id").notNull(),
    grossQuantity: qty("gross_quantity"),
    inboundQuantity: qty("inbound_quantity").notNull(),
    quantity: qty("quantity"),
    unitPrice: qty("unit_price").notNull(),
    unitPriceTaxMode: unitPriceTaxMode("unit_price_tax_mode").notNull(),
    taxCategoryId: uuid("tax_category_id").notNull(),
    lineAmount: integer("line_amount"),
    memo: text("memo"),
    internalMemo: text("internal_memo"),
  },
  (t) => [
    fk("purchase_lines", t.documentId, purchaseDocuments.id, "cascade"),
    fk("purchase_lines", t.specId, specs.id),
    fk("purchase_lines", t.partnerId, partners.id),
    fk("purchase_lines", t.taxCategoryId, taxCategories.id),
    unique("purchase_lines_document_id_line_no_key").on(t.documentId, t.lineNo),
    index("purchase_lines_spec_id_partner_id_idx").on(t.specId, t.partnerId),
    index("purchase_lines_partner_id_idx").on(t.partnerId),
    index("purchase_lines_tax_category_id_idx").on(t.taxCategoryId),
    check("purchase_lines_gross_quantity_check", sql`${t.grossQuantity} <> 0`),
    check("purchase_lines_inbound_quantity_check", sql`${t.inboundQuantity} <> 0`),
    check("purchase_lines_quantity_check", sql`${t.quantity} <> 0`),
    // 清算数量が NULL（重量が未確定）の行は金額も NULL
    check("purchase_lines_line_amount_check", sql`(${t.quantity} IS NULL) = (${t.lineAmount} IS NULL)`),
  ],
);

export const purchaseLineAuxiliaries = pgTable(
  "purchase_line_auxiliaries",
  {
    id: id(),
    lineId: uuid("line_id").notNull(),
    auxiliaryQuantityTypeId: uuid("auxiliary_quantity_type_id").notNull(),
    name: text("name").notNull(),
    unitName: text("unit_name").notNull(),
    quantity: qty("quantity").notNull(),
  },
  (t) => [
    fk("purchase_line_auxiliaries", t.lineId, purchaseLines.id, "cascade"),
    fk("purchase_line_auxiliaries", t.auxiliaryQuantityTypeId, auxiliaryQuantityTypes.id),
    unique("purchase_line_auxiliaries_line_id_type_id_key").on(t.lineId, t.auxiliaryQuantityTypeId),
    index("purchase_line_auxiliaries_auxiliary_quantity_type_id_idx").on(t.auxiliaryQuantityTypeId),
  ],
);

export const purchaseDocumentVersions = pgTable(
  "purchase_document_versions",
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
    fk("purchase_document_versions", t.documentId, purchaseDocuments.id),
    unique("purchase_document_versions_document_id_version_key").on(t.documentId, t.version),
  ],
);

/** 仕入の下書き（クイック仕入の作業メモ。設計 2026-12-07 §4.4）。必須は区分だけ。在庫・買掛には入らず、版も持たない */
export const purchaseDrafts = pgTable(
  "purchase_drafts",
  {
    id: id(),
    categoryId: uuid("category_id").notNull(),
    purchaseDate: date("purchase_date"),
    partnerId: uuid("partner_id"),
    itemId: uuid("item_id"),
    specId: uuid("spec_id"),
    grossQuantity: qty("gross_quantity"),
    quantity: qty("quantity"),
    unitPrice: qty("unit_price"),
    memo: text("memo"),
    auxiliaries: jsonb("auxiliaries").$type<{ typeId: string; quantity: string }[]>().notNull().default([]),
    completedPurchaseId: uuid("completed_purchase_id"),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    ...auditColumns(),
  },
  (t) => [
    fk("purchase_drafts", t.categoryId, itemCategories.id),
    fk("purchase_drafts", t.partnerId, partners.id),
    fk("purchase_drafts", t.itemId, items.id),
    fk("purchase_drafts", t.specId, specs.id),
    fk("purchase_drafts", t.completedPurchaseId, purchaseDocuments.id),
    check("purchase_drafts_completed_check", sql`(${t.completedPurchaseId} IS NULL) = (${t.completedAt} IS NULL)`),
    // 一覧は仕上げていない下書きだけ
    index("purchase_drafts_open_idx")
      .on(t.createdAt)
      .where(sql`${t.completedPurchaseId} IS NULL`),
    index("purchase_drafts_category_id_idx").on(t.categoryId),
    index("purchase_drafts_partner_id_idx").on(t.partnerId),
    index("purchase_drafts_item_id_idx").on(t.itemId),
    index("purchase_drafts_spec_id_idx").on(t.specId),
    index("purchase_drafts_completed_purchase_id_idx").on(t.completedPurchaseId),
  ],
);
