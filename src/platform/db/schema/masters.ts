// 責務: マスタ 12 表（設計 §4.1）。制約と索引の名前は <表>_<列>_<種類>（§3.2）。マスタへの FK は RESTRICT（§3.6）
import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  numeric,
  pgTable,
  text,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

import { pricingMode, roundingMethod, roundingTarget } from "./enums";
import { auditColumns } from "./system";

const id = () => uuid("id").primaryKey().defaultRandom();
const version = () => integer("version").notNull().default(1);

export const partners = pgTable(
  "partners",
  {
    id: id(),
    name: text("name").notNull(),
    isSupplier: boolean("is_supplier").notNull().default(false),
    isCustomer: boolean("is_customer").notNull().default(false),
    isSystemCompany: boolean("is_system_company").notNull().default(false),
    phone: text("phone"),
    postalCode: text("postal_code"),
    address: text("address"),
    memo: text("memo"),
    hasInvoiceRegistration: boolean("has_invoice_registration").notNull().default(false),
    invoiceRegistrationNumber: text("invoice_registration_number"),
    invoiceEffectiveFrom: date("invoice_effective_from"),
    isSuspended: boolean("is_suspended").notNull().default(false),
    version: version(),
    ...auditColumns(),
  },
  (t) => [
    check("partners_role_check", sql`${t.isSupplier} OR ${t.isCustomer} OR ${t.isSystemCompany}`),
    check(
      "partners_invoice_registration_check",
      sql`NOT ${t.hasInvoiceRegistration} OR (${t.invoiceRegistrationNumber} IS NOT NULL AND ${t.invoiceRegistrationNumber} ~ '^T[0-9]{13}$' AND ${t.invoiceEffectiveFrom} IS NOT NULL)`,
    ),
    uniqueIndex("partners_is_system_company_key")
      .on(t.isSystemCompany)
      .where(sql`${t.isSystemCompany}`),
    index("partners_name_idx").on(t.name),
  ],
);

export const units = pgTable(
  "units",
  {
    id: id(),
    name: text("name").notNull(),
    sortOrder: integer("sort_order").notNull().default(0),
    memo: text("memo"),
    isSuspended: boolean("is_suspended").notNull().default(false),
    version: version(),
    ...auditColumns(),
  },
  (t) => [unique("units_name_key").on(t.name)],
);

export const taxCategories = pgTable(
  "tax_categories",
  {
    id: id(),
    name: text("name").notNull(),
    isZeroRate: boolean("is_zero_rate").notNull().default(false),
    sortOrder: integer("sort_order").notNull().default(0),
    isSuspended: boolean("is_suspended").notNull().default(false),
    version: version(),
    ...auditColumns(),
  },
  (t) => [unique("tax_categories_name_key").on(t.name)],
);

export const consumptionTaxRates = pgTable(
  "consumption_tax_rates",
  {
    id: id(),
    taxCategoryId: uuid("tax_category_id").notNull(),
    ratePercent: numeric("rate_percent", { precision: 5, scale: 2 }).notNull(),
    effectiveFrom: date("effective_from").notNull(),
    ...auditColumns(),
  },
  (t) => [
    foreignKey({
      name: "consumption_tax_rates_tax_category_id_fkey",
      columns: [t.taxCategoryId],
      foreignColumns: [taxCategories.id],
    }).onDelete("restrict"),
    unique("consumption_tax_rates_tax_category_id_effective_from_key").on(t.taxCategoryId, t.effectiveFrom),
    check("consumption_tax_rates_rate_percent_check", sql`${t.ratePercent} >= 0 AND ${t.ratePercent} < 100`),
  ],
);

export const roundingRules = pgTable(
  "rounding_rules",
  {
    id: id(),
    target: roundingTarget("target").notNull(),
    method: roundingMethod("method").notNull(),
    effectiveFrom: date("effective_from").notNull(),
    memo: text("memo"),
    ...auditColumns(),
  },
  (t) => [unique("rounding_rules_target_effective_from_key").on(t.target, t.effectiveFrom)],
);

export const itemCategories = pgTable(
  "item_categories",
  {
    id: id(),
    name: text("name").notNull(),
    sortOrder: integer("sort_order").notNull().default(0),
    defaultTaxCategoryId: uuid("default_tax_category_id").notNull(),
    pricingMode: pricingMode("pricing_mode").notNull().default("standard"),
    tracksInventory: boolean("tracks_inventory").notNull().default(false),
    splitInventoryBySupplier: boolean("split_inventory_by_supplier").notNull().default(false),
    requiresStrictInboundQuantity: boolean("requires_strict_inbound_quantity").notNull().default(false),
    allowsSurcharge: boolean("allows_surcharge").notNull().default(false),
    allowsAuxiliaryQuantity: boolean("allows_auxiliary_quantity").notNull().default(false),
    allowsOwnHarvest: boolean("allows_own_harvest").notNull().default(false),
    allowsSettlementAdjustment: boolean("allows_settlement_adjustment").notNull().default(false),
    usesSpecs: boolean("uses_specs").notNull().default(false),
    printSpecOnDocuments: boolean("print_spec_on_documents").notNull().default(false),
    memo: text("memo"),
    isSuspended: boolean("is_suspended").notNull().default(false),
    version: version(),
    ...auditColumns(),
  },
  (t) => [
    foreignKey({
      name: "item_categories_default_tax_category_id_fkey",
      columns: [t.defaultTaxCategoryId],
      foreignColumns: [taxCategories.id],
    }).onDelete("restrict"),
    unique("item_categories_name_key").on(t.name),
    index("item_categories_default_tax_category_id_idx").on(t.defaultTaxCategoryId),
    check("item_categories_split_inventory_check", sql`NOT ${t.splitInventoryBySupplier} OR ${t.tracksInventory}`),
    check(
      "item_categories_strict_inbound_check",
      sql`NOT ${t.requiresStrictInboundQuantity} OR (${t.tracksInventory} AND ${t.pricingMode} = 'weight_settlement')`,
    ),
    // 調整項目は標準方式で、在庫・加算・補助数量・自家収穫・規格・規格の印字の各オプションは OFF
    check(
      "item_categories_settlement_adjustment_check",
      sql`NOT ${t.allowsSettlementAdjustment} OR (${t.pricingMode} = 'standard' AND NOT ${t.tracksInventory} AND NOT ${t.splitInventoryBySupplier} AND NOT ${t.requiresStrictInboundQuantity} AND NOT ${t.allowsSurcharge} AND NOT ${t.allowsAuxiliaryQuantity} AND NOT ${t.allowsOwnHarvest} AND NOT ${t.usesSpecs} AND NOT ${t.printSpecOnDocuments})`,
    ),
  ],
);

export const surchargeTypes = pgTable(
  "surcharge_types",
  {
    id: id(),
    itemCategoryId: uuid("item_category_id").notNull(),
    name: text("name").notNull(),
    surchargeUnitPrice: integer("surcharge_unit_price").notNull(),
    sortOrder: integer("sort_order").notNull().default(0),
    memo: text("memo"),
    isSuspended: boolean("is_suspended").notNull().default(false),
    ...auditColumns(),
  },
  (t) => [
    foreignKey({
      name: "surcharge_types_item_category_id_fkey",
      columns: [t.itemCategoryId],
      foreignColumns: [itemCategories.id],
    }).onDelete("restrict"),
    index("surcharge_types_item_category_id_sort_order_idx").on(t.itemCategoryId, t.sortOrder),
  ],
);

export const auxiliaryQuantityTypes = pgTable(
  "auxiliary_quantity_types",
  {
    id: id(),
    itemCategoryId: uuid("item_category_id").notNull(),
    name: text("name").notNull(),
    unitId: uuid("unit_id").notNull(),
    sortOrder: integer("sort_order").notNull().default(0),
    memo: text("memo"),
    isSuspended: boolean("is_suspended").notNull().default(false),
    ...auditColumns(),
  },
  (t) => [
    foreignKey({
      name: "auxiliary_quantity_types_item_category_id_fkey",
      columns: [t.itemCategoryId],
      foreignColumns: [itemCategories.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "auxiliary_quantity_types_unit_id_fkey",
      columns: [t.unitId],
      foreignColumns: [units.id],
    }).onDelete("restrict"),
    index("auxiliary_quantity_types_item_category_id_sort_order_idx").on(t.itemCategoryId, t.sortOrder),
    index("auxiliary_quantity_types_unit_id_idx").on(t.unitId),
  ],
);

const stockThreshold = () => ({
  stockLow: numeric("stock_low", { precision: 18, scale: 4 }),
  stockMax: numeric("stock_max", { precision: 18, scale: 4 }),
});

export const items = pgTable(
  "items",
  {
    id: id(),
    categoryId: uuid("category_id").notNull(),
    name: text("name").notNull(),
    unitId: uuid("unit_id").notNull(),
    sortOrder: integer("sort_order").notNull().default(0),
    memo: text("memo"),
    isSuspended: boolean("is_suspended").notNull().default(false),
    ...stockThreshold(),
    version: version(),
    ...auditColumns(),
  },
  (t) => [
    foreignKey({
      name: "items_category_id_fkey",
      columns: [t.categoryId],
      foreignColumns: [itemCategories.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "items_unit_id_fkey",
      columns: [t.unitId],
      foreignColumns: [units.id],
    }).onDelete("restrict"),
    index("items_category_id_sort_order_idx").on(t.categoryId, t.sortOrder),
    index("items_unit_id_idx").on(t.unitId),
    check(
      "items_stock_threshold_check",
      sql`(${t.stockLow} IS NULL) = (${t.stockMax} IS NULL) AND (${t.stockLow} IS NULL OR ${t.stockLow} <= ${t.stockMax})`,
    ),
  ],
);

export const specs = pgTable(
  "specs",
  {
    id: id(),
    itemId: uuid("item_id").notNull(),
    name: text("name").notNull(),
    isBase: boolean("is_base").notNull().default(false),
    sortOrder: integer("sort_order").notNull().default(0),
    memo: text("memo"),
    isSuspended: boolean("is_suspended").notNull().default(false),
    ...stockThreshold(),
    ...auditColumns(),
  },
  (t) => [
    foreignKey({
      name: "specs_item_id_fkey",
      columns: [t.itemId],
      foreignColumns: [items.id],
    }).onDelete("restrict"),
    unique("specs_item_id_name_key").on(t.itemId, t.name),
    uniqueIndex("specs_item_id_is_base_key")
      .on(t.itemId)
      .where(sql`${t.isBase}`),
    check(
      "specs_stock_threshold_check",
      sql`(${t.stockLow} IS NULL) = (${t.stockMax} IS NULL) AND (${t.stockLow} IS NULL OR ${t.stockLow} <= ${t.stockMax})`,
    ),
  ],
);

export const priceRevisions = pgTable(
  "price_revisions",
  {
    id: id(),
    effectiveFrom: date("effective_from").notNull(),
    memo: text("memo"),
    version: version(),
    ...auditColumns(),
  },
  (t) => [unique("price_revisions_effective_from_key").on(t.effectiveFrom)],
);

export const priceRevisionLines = pgTable(
  "price_revision_lines",
  {
    id: id(),
    revisionId: uuid("revision_id").notNull(),
    specId: uuid("spec_id").notNull(),
    purchaseUnitPrice: integer("purchase_unit_price"),
    salesUnitPrice: integer("sales_unit_price"),
    ...auditColumns(),
  },
  (t) => [
    foreignKey({
      name: "price_revision_lines_revision_id_fkey",
      columns: [t.revisionId],
      foreignColumns: [priceRevisions.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "price_revision_lines_spec_id_fkey",
      columns: [t.specId],
      foreignColumns: [specs.id],
    }).onDelete("restrict"),
    unique("price_revision_lines_revision_id_spec_id_key").on(t.revisionId, t.specId),
    check("price_revision_lines_not_empty", sql`${t.purchaseUnitPrice} IS NOT NULL OR ${t.salesUnitPrice} IS NOT NULL`),
    check(
      "price_revision_lines_price_check",
      sql`(${t.purchaseUnitPrice} IS NULL OR ${t.purchaseUnitPrice} >= 0) AND (${t.salesUnitPrice} IS NULL OR ${t.salesUnitPrice} >= 0)`,
    ),
    index("price_revision_lines_spec_id_idx").on(t.specId),
  ],
);

export const companyProfile = pgTable(
  "company_profile",
  {
    singleton: boolean("singleton").primaryKey().default(true),
    id: uuid("id").notNull().defaultRandom(),
    organizationName: text("organization_name").notNull().default(""),
    postalCode: text("postal_code"),
    address: text("address"),
    phone: text("phone"),
    representativeName: text("representative_name"),
    hasInvoiceRegistration: boolean("has_invoice_registration").notNull().default(false),
    invoiceRegistrationNumber: text("invoice_registration_number"),
    invoiceEffectiveFrom: date("invoice_effective_from"),
    bankName: text("bank_name"),
    bankBranchName: text("bank_branch_name"),
    bankAccountType: text("bank_account_type"),
    bankAccountNumber: text("bank_account_number"),
    bankAccountHolder: text("bank_account_holder"),
    roundSealPath: text("round_seal_path"),
    roundSealSizeMm: numeric("round_seal_size_mm", { precision: 6, scale: 2 }),
    squareSealPath: text("square_seal_path"),
    squareSealSizeMm: numeric("square_seal_size_mm", { precision: 6, scale: 2 }),
    logoPath: text("logo_path"),
    version: version(),
    ...auditColumns(),
  },
  (t) => [unique("company_profile_id_key").on(t.id), check("company_profile_singleton_check", sql`${t.singleton}`)],
);
