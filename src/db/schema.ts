import { pgTable, index, uuid, varchar, boolean, date, timestamp, uniqueIndex, smallint, foreignKey, integer, numeric, doublePrecision, check, pgMaterializedView, text } from "drizzle-orm/pg-core"
import { sql } from "drizzle-orm"



export const partners = pgTable("partners", {
	id: uuid().primaryKey().notNull(),
	name: varchar({ length: 200 }).notNull(),
	isSupplier: boolean("is_supplier").notNull(),
	isCustomer: boolean("is_customer").notNull(),
	isSystemCompany: boolean("is_system_company").notNull(),
	phone: varchar({ length: 40 }),
	postalCode: varchar("postal_code", { length: 16 }),
	address: varchar({ length: 400 }),
	memo: varchar({ length: 2000 }),
	hasInvoiceRegistration: boolean("has_invoice_registration").notNull(),
	invoiceRegistrationNumber: varchar("invoice_registration_number", { length: 14 }),
	invoiceEffectiveFrom: date("invoice_effective_from"),
	isSuspended: boolean("is_suspended").notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	index("IX_partners_name").using("btree", table.name.asc().nullsLast().op("text_ops")),
]);

export const roundingRules = pgTable("rounding_rules", {
	id: uuid().primaryKey().notNull(),
	target: smallint().notNull(),
	method: smallint().notNull(),
	effectiveFrom: date("effective_from").notNull(),
}, (table) => [
	uniqueIndex("IX_rounding_rules_target_effective_from").using("btree", table.target.asc().nullsLast().op("int2_ops"), table.effectiveFrom.asc().nullsLast().op("int2_ops")),
]);

export const itemCategories = pgTable("item_categories", {
	id: uuid().primaryKey().notNull(),
	name: varchar({ length: 80 }).notNull(),
	tracksInventory: boolean("tracks_inventory").notNull(),
	splitInventoryBySupplier: boolean("split_inventory_by_supplier").notNull(),
	allowsSurcharge: boolean("allows_surcharge").notNull(),
	allowsAuxiliaryQuantity: boolean("allows_auxiliary_quantity").notNull(),
	usesSpecs: boolean("uses_specs").notNull(),
	defaultTaxCategoryId: uuid("default_tax_category_id").notNull(),
	purchasePricingMode: smallint("purchase_pricing_mode").notNull(),
	requiresStrictInboundQuantity: boolean("requires_strict_inbound_quantity").notNull(),
	isSuspended: boolean("is_suspended").notNull(),
	sortOrder: integer("sort_order").default(0).notNull(),
	allowsOwnHarvest: boolean("allows_own_harvest").default(false).notNull(),
	allowsSettlementAdjustment: boolean("allows_settlement_adjustment").default(false).notNull(),
	printSpecOnDocuments: boolean("print_spec_on_documents").default(true).notNull(),
}, (table) => [
	index("IX_item_categories_default_tax_category_id").using("btree", table.defaultTaxCategoryId.asc().nullsLast().op("uuid_ops")),
	uniqueIndex("IX_item_categories_name").using("btree", table.name.asc().nullsLast().op("text_ops")),
	index("IX_item_categories_sort_order").using("btree", table.sortOrder.asc().nullsLast().op("int4_ops")),
	foreignKey({
			columns: [table.defaultTaxCategoryId],
			foreignColumns: [taxCategories.id],
			name: "FK_item_categories_tax_categories_default_tax_category_id"
		}).onDelete("restrict"),
]);

export const units = pgTable("units", {
	id: uuid().primaryKey().notNull(),
	name: varchar({ length: 40 }).notNull(),
	isSuspended: boolean("is_suspended").notNull(),
	sortOrder: integer("sort_order").default(0).notNull(),
}, (table) => [
	uniqueIndex("IX_units_name").using("btree", table.name.asc().nullsLast().op("text_ops")),
	index("IX_units_sort_order").using("btree", table.sortOrder.asc().nullsLast().op("int4_ops")),
]);

export const auxiliaryQuantityTypes = pgTable("auxiliary_quantity_types", {
	id: uuid().primaryKey().notNull(),
	itemCategoryId: uuid("item_category_id").notNull(),
	name: varchar({ length: 80 }).notNull(),
	unitId: uuid("unit_id").notNull(),
	sortOrder: integer("sort_order").notNull(),
	memo: varchar({ length: 2000 }),
	isSuspended: boolean("is_suspended").notNull(),
}, (table) => [
	index("IX_auxiliary_quantity_types_item_category_id_sort_order").using("btree", table.itemCategoryId.asc().nullsLast().op("int4_ops"), table.sortOrder.asc().nullsLast().op("int4_ops")),
	index("IX_auxiliary_quantity_types_unit_id").using("btree", table.unitId.asc().nullsLast().op("uuid_ops")),
	foreignKey({
			columns: [table.itemCategoryId],
			foreignColumns: [itemCategories.id],
			name: "FK_auxiliary_quantity_types_item_categories_item_category_id"
		}).onDelete("restrict"),
	foreignKey({
			columns: [table.unitId],
			foreignColumns: [units.id],
			name: "FK_auxiliary_quantity_types_units_unit_id"
		}).onDelete("restrict"),
]);

export const specs = pgTable("specs", {
	id: uuid().primaryKey().notNull(),
	itemId: uuid("item_id").notNull(),
	name: varchar({ length: 200 }).notNull(),
	purchaseUnitPrice: integer("purchase_unit_price").notNull(),
	salesUnitPrice: integer("sales_unit_price").notNull(),
	isBase: boolean("is_base").notNull(),
	memo: varchar({ length: 2000 }),
	isSuspended: boolean("is_suspended").notNull(),
	sortOrder: integer("sort_order").default(0).notNull(),
}, (table) => [
	uniqueIndex("IX_specs_item_id_name").using("btree", table.itemId.asc().nullsLast().op("text_ops"), table.name.asc().nullsLast().op("text_ops")),
	index("IX_specs_item_id_sort_order").using("btree", table.itemId.asc().nullsLast().op("uuid_ops"), table.sortOrder.asc().nullsLast().op("int4_ops")),
	uniqueIndex("ix_specs_one_base_per_item").using("btree", table.itemId.asc().nullsLast().op("uuid_ops")).where(sql`(is_base = true)`),
	foreignKey({
			columns: [table.itemId],
			foreignColumns: [items.id],
			name: "FK_specs_items_item_id"
		}).onDelete("restrict"),
]);

export const unitPriceExceptions = pgTable("unit_price_exceptions", {
	id: uuid().primaryKey().notNull(),
	partnerId: uuid("partner_id").notNull(),
	specId: uuid("spec_id").notNull(),
	effectiveFrom: date("effective_from").notNull(),
	purchaseUnitPrice: integer("purchase_unit_price").notNull(),
	salesUnitPrice: integer("sales_unit_price").notNull(),
}, (table) => [
	uniqueIndex("IX_unit_price_exceptions_partner_id_spec_id_effective_from").using("btree", table.partnerId.asc().nullsLast().op("date_ops"), table.specId.asc().nullsLast().op("date_ops"), table.effectiveFrom.asc().nullsLast().op("uuid_ops")),
	index("IX_unit_price_exceptions_spec_id").using("btree", table.specId.asc().nullsLast().op("uuid_ops")),
	foreignKey({
			columns: [table.partnerId],
			foreignColumns: [partners.id],
			name: "FK_unit_price_exceptions_partners_partner_id"
		}).onDelete("restrict"),
	foreignKey({
			columns: [table.specId],
			foreignColumns: [specs.id],
			name: "FK_unit_price_exceptions_specs_spec_id"
		}).onDelete("restrict"),
]);

export const stockThresholds = pgTable("stock_thresholds", {
	id: uuid().primaryKey().notNull(),
	itemId: uuid("item_id").notNull(),
	maxQuantity: numeric("max_quantity", { precision: 18, scale:  4 }).notNull(),
	lowQuantity: numeric("low_quantity", { precision: 18, scale:  4 }).notNull(),
	specId: uuid("spec_id"),
}, (table) => [
	index("IX_stock_thresholds_item_id").using("btree", table.itemId.asc().nullsLast().op("uuid_ops")),
	uniqueIndex("ix_stock_thresholds_item_scope").using("btree", table.itemId.asc().nullsLast().op("uuid_ops")).where(sql`(spec_id IS NULL)`),
	uniqueIndex("ix_stock_thresholds_spec_scope").using("btree", table.specId.asc().nullsLast().op("uuid_ops")).where(sql`(spec_id IS NOT NULL)`),
	foreignKey({
			columns: [table.itemId],
			foreignColumns: [items.id],
			name: "FK_stock_thresholds_items_item_id"
		}).onDelete("restrict"),
	foreignKey({
			columns: [table.specId],
			foreignColumns: [specs.id],
			name: "FK_stock_thresholds_specs_spec_id"
		}).onDelete("restrict"),
]);

export const settlementPrintMergeGroups = pgTable("settlement_print_merge_groups", {
	id: uuid().primaryKey().notNull(),
	revisionId: uuid("revision_id").notNull(),
	displayPartnerId: uuid("display_partner_id"),
	sortOrder: integer("sort_order").notNull(),
	memo: varchar({ length: 2000 }),
	displayDate: date("display_date"),
	displayItemId: uuid("display_item_id"),
	showSpec: boolean("show_spec").default(true).notNull(),
}, (table) => [
	index("IX_settlement_print_merge_groups_display_item_id").using("btree", table.displayItemId.asc().nullsLast().op("uuid_ops")),
	index("IX_settlement_print_merge_groups_display_partner_id").using("btree", table.displayPartnerId.asc().nullsLast().op("uuid_ops")),
	index("IX_settlement_print_merge_groups_revision_id_sort_order").using("btree", table.revisionId.asc().nullsLast().op("uuid_ops"), table.sortOrder.asc().nullsLast().op("int4_ops")),
	foreignKey({
			columns: [table.displayPartnerId],
			foreignColumns: [partners.id],
			name: "FK_settlement_print_merge_groups_partners_display_partner_id"
		}).onDelete("restrict"),
	foreignKey({
			columns: [table.revisionId],
			foreignColumns: [settlementUnitRevisions.id],
			name: "FK_settlement_print_merge_groups_settlement_unit_revisions_rev~"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.displayItemId],
			foreignColumns: [items.id],
			name: "FK_settlement_print_merge_groups_items_display_item_id"
		}).onDelete("restrict"),
]);

export const settlementPrintLineSpecs = pgTable("settlement_print_line_specs", {
	id: uuid().primaryKey().notNull(),
	revisionId: uuid("revision_id").notNull(),
	documentId: uuid("document_id").notNull(),
	lineId: uuid("line_id").notNull(),
	showSpec: boolean("show_spec").notNull(),
}, (table) => [
	uniqueIndex("IX_settlement_print_line_specs_revision_id_document_id_line_id").using("btree", table.revisionId.asc().nullsLast().op("uuid_ops"), table.documentId.asc().nullsLast().op("uuid_ops"), table.lineId.asc().nullsLast().op("uuid_ops")),
	foreignKey({
			columns: [table.revisionId],
			foreignColumns: [settlementUnitRevisions.id],
			name: "FK_settlement_print_line_specs_settlement_unit_revisions_revis~"
		}).onDelete("cascade"),
]);

export const settlementUnitOffsetRefs = pgTable("settlement_unit_offset_refs", {
	id: uuid().primaryKey().notNull(),
	revisionId: uuid("revision_id").notNull(),
	offsetEntryId: uuid("offset_entry_id").notNull(),
	amount: integer().notNull(),
}, (table) => [
	index("IX_settlement_unit_offset_refs_offset_entry_id").using("btree", table.offsetEntryId.asc().nullsLast().op("uuid_ops")),
	uniqueIndex("IX_settlement_unit_offset_refs_revision_id_offset_entry_id").using("btree", table.revisionId.asc().nullsLast().op("uuid_ops"), table.offsetEntryId.asc().nullsLast().op("uuid_ops")),
	foreignKey({
			columns: [table.offsetEntryId],
			foreignColumns: [settlementEntries.id],
			name: "FK_settlement_unit_offset_refs_settlement_entries_offset_entry~"
		}).onDelete("restrict"),
	foreignKey({
			columns: [table.revisionId],
			foreignColumns: [settlementUnitRevisions.id],
			name: "FK_settlement_unit_offset_refs_settlement_unit_revisions_revis~"
		}).onDelete("cascade"),
]);

export const companyProfiles = pgTable("company_profiles", {
	id: uuid().primaryKey().notNull(),
	organizationName: varchar("organization_name", { length: 200 }).notNull(),
	postalCode: varchar("postal_code", { length: 16 }),
	address: varchar({ length: 400 }),
	phone: varchar({ length: 40 }),
	representativeName: varchar("representative_name", { length: 80 }),
	hasInvoiceRegistration: boolean("has_invoice_registration").notNull(),
	invoiceRegistrationNumber: varchar("invoice_registration_number", { length: 14 }),
	invoiceEffectiveFrom: date("invoice_effective_from"),
	bankAccountHolder: varchar("bank_account_holder", { length: 100 }),
	bankAccountNumber: varchar("bank_account_number", { length: 32 }),
	bankAccountType: varchar("bank_account_type", { length: 20 }),
	bankBranchName: varchar("bank_branch_name", { length: 100 }),
	bankName: varchar("bank_name", { length: 100 }),
	sealImagePath: varchar("seal_image_path", { length: 400 }),
	sealSizeMm: doublePrecision("seal_size_mm"),
	squareSealImagePath: varchar("square_seal_image_path", { length: 400 }),
	squareSealSizeMm: doublePrecision("square_seal_size_mm"),
	logoImagePath: varchar("logo_image_path", { length: 400 }),
});

export const items = pgTable("items", {
	id: uuid().primaryKey().notNull(),
	name: varchar({ length: 200 }).notNull(),
	categoryId: uuid("category_id").notNull(),
	unitId: uuid("unit_id").notNull(),
	memo: varchar({ length: 2000 }),
	isSuspended: boolean("is_suspended").notNull(),
	sortOrder: integer("sort_order").default(0).notNull(),
}, (table) => [
	index("IX_items_category_id").using("btree", table.categoryId.asc().nullsLast().op("uuid_ops")),
	index("IX_items_category_id_sort_order").using("btree", table.categoryId.asc().nullsLast().op("int4_ops"), table.sortOrder.asc().nullsLast().op("uuid_ops")),
	index("IX_items_name").using("btree", table.name.asc().nullsLast().op("text_ops")),
	index("IX_items_unit_id").using("btree", table.unitId.asc().nullsLast().op("uuid_ops")),
	foreignKey({
			columns: [table.categoryId],
			foreignColumns: [itemCategories.id],
			name: "FK_items_item_categories_category_id"
		}).onDelete("restrict"),
	foreignKey({
			columns: [table.unitId],
			foreignColumns: [units.id],
			name: "FK_items_units_unit_id"
		}).onDelete("restrict"),
]);

export const surchargeTypes = pgTable("surcharge_types", {
	id: uuid().primaryKey().notNull(),
	itemCategoryId: uuid("item_category_id").notNull(),
	name: varchar({ length: 80 }).notNull(),
	surchargeUnitPrice: integer("surcharge_unit_price").notNull(),
	sortOrder: integer("sort_order").notNull(),
	memo: varchar({ length: 2000 }),
	isSuspended: boolean("is_suspended").notNull(),
}, (table) => [
	index("IX_surcharge_types_item_category_id_sort_order").using("btree", table.itemCategoryId.asc().nullsLast().op("int4_ops"), table.sortOrder.asc().nullsLast().op("int4_ops")),
	foreignKey({
			columns: [table.itemCategoryId],
			foreignColumns: [itemCategories.id],
			name: "FK_surcharge_types_item_categories_item_category_id"
		}).onDelete("restrict"),
]);

export const taxCategories = pgTable("tax_categories", {
	id: uuid().primaryKey().notNull(),
	name: varchar({ length: 80 }).notNull(),
	isZeroRate: boolean("is_zero_rate").notNull(),
	sortOrder: integer("sort_order").notNull(),
	isSuspended: boolean("is_suspended").notNull(),
}, (table) => [
	uniqueIndex("IX_tax_categories_name").using("btree", table.name.asc().nullsLast().op("text_ops")),
	index("IX_tax_categories_sort_order").using("btree", table.sortOrder.asc().nullsLast().op("int4_ops")),
]);

export const consumptionTaxRates = pgTable("consumption_tax_rates", {
	id: uuid().primaryKey().notNull(),
	taxCategoryId: uuid("tax_category_id").notNull(),
	ratePercent: numeric("rate_percent", { precision: 5, scale:  2 }).notNull(),
	effectiveFrom: date("effective_from").notNull(),
}, (table) => [
	uniqueIndex("IX_consumption_tax_rates_tax_category_id_effective_from").using("btree", table.taxCategoryId.asc().nullsLast().op("date_ops"), table.effectiveFrom.asc().nullsLast().op("date_ops")),
	foreignKey({
			columns: [table.taxCategoryId],
			foreignColumns: [taxCategories.id],
			name: "FK_consumption_tax_rates_tax_categories_tax_category_id"
		}).onDelete("restrict"),
]);

export const purchaseDocuments = pgTable("purchase_documents", {
	id: uuid().primaryKey().notNull(),
	documentNumber: varchar("document_number", { length: 32 }).notNull(),
	kind: smallint().notNull(),
	currentSettlementUnitId: uuid("current_settlement_unit_id"),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).notNull(),
}, (table) => [
	index("IX_purchase_documents_current_settlement_unit_id").using("btree", table.currentSettlementUnitId.asc().nullsLast().op("uuid_ops")),
	uniqueIndex("IX_purchase_documents_document_number").using("btree", table.documentNumber.asc().nullsLast().op("text_ops")),
	foreignKey({
			columns: [table.currentSettlementUnitId],
			foreignColumns: [settlementUnits.id],
			name: "FK_purchase_documents_settlement_units_current_settlement_unit~"
		}).onDelete("set null"),
]);

export const purchaseDocumentRevisions = pgTable("purchase_document_revisions", {
	id: uuid().primaryKey().notNull(),
	documentId: uuid("document_id").notNull(),
	revisionNumber: integer("revision_number").notNull(),
	isLatest: boolean("is_latest").notNull(),
	isVoid: boolean("is_void").notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).notNull(),
	purchaseDate: date("purchase_date").notNull(),
	defaultPartnerId: uuid("default_partner_id"),
	memo: varchar({ length: 2000 }),
	defaultTaxCategoryId: uuid("default_tax_category_id").notNull(),
	roundingMethod: smallint("rounding_method").notNull(),
	invoiceRegistrationConfirmed: boolean("invoice_registration_confirmed").notNull(),
	taxExcludedTotal: integer("tax_excluded_total").notNull(),
	internalMemo: varchar("internal_memo", { length: 2000 }),
	deliveryDate: date("delivery_date"),
}, (table) => [
	index("IX_purchase_document_revisions_default_partner_id").using("btree", table.defaultPartnerId.asc().nullsLast().op("uuid_ops")),
	index("IX_purchase_document_revisions_default_tax_category_id").using("btree", table.defaultTaxCategoryId.asc().nullsLast().op("uuid_ops")),
	uniqueIndex("IX_purchase_document_revisions_document_id_revision_number").using("btree", table.documentId.asc().nullsLast().op("int4_ops"), table.revisionNumber.asc().nullsLast().op("uuid_ops")),
	uniqueIndex("ix_purchase_document_revisions_latest").using("btree", table.documentId.asc().nullsLast().op("uuid_ops")).where(sql`(is_latest = true)`),
	foreignKey({
			columns: [table.defaultPartnerId],
			foreignColumns: [partners.id],
			name: "FK_purchase_document_revisions_partners_default_partner_id"
		}).onDelete("restrict"),
	foreignKey({
			columns: [table.documentId],
			foreignColumns: [purchaseDocuments.id],
			name: "FK_purchase_document_revisions_purchase_documents_document_id"
		}).onDelete("restrict"),
	foreignKey({
			columns: [table.defaultTaxCategoryId],
			foreignColumns: [taxCategories.id],
			name: "FK_purchase_document_revisions_tax_categories_default_tax_cate~"
		}).onDelete("restrict"),
]);

export const purchaseLines = pgTable("purchase_lines", {
	id: uuid().primaryKey().notNull(),
	revisionId: uuid("revision_id").notNull(),
	sortOrder: integer("sort_order").notNull(),
	specId: uuid("spec_id").notNull(),
	partnerId: uuid("partner_id").notNull(),
	grossQuantity: numeric("gross_quantity", { precision: 18, scale:  4 }),
	inboundQuantity: numeric("inbound_quantity", { precision: 18, scale:  4 }).notNull(),
	quantity: numeric({ precision: 18, scale:  4 }).notNull(),
	unitPrice: numeric("unit_price").notNull(),
	appliedUnitPriceId: uuid("applied_unit_price_id"),
	lineAmount: integer("line_amount").notNull(),
	taxCategoryId: uuid("tax_category_id").notNull(),
	memo: varchar({ length: 2000 }),
	internalMemo: varchar("internal_memo", { length: 2000 }),
	unitPriceTaxMode: smallint("unit_price_tax_mode").default(0).notNull(),
}, (table) => [
	index("IX_purchase_lines_applied_unit_price_id").using("btree", table.appliedUnitPriceId.asc().nullsLast().op("uuid_ops")),
	index("IX_purchase_lines_partner_id").using("btree", table.partnerId.asc().nullsLast().op("uuid_ops")),
	index("IX_purchase_lines_revision_id_sort_order").using("btree", table.revisionId.asc().nullsLast().op("int4_ops"), table.sortOrder.asc().nullsLast().op("uuid_ops")),
	index("IX_purchase_lines_spec_id").using("btree", table.specId.asc().nullsLast().op("uuid_ops")),
	index("IX_purchase_lines_tax_category_id").using("btree", table.taxCategoryId.asc().nullsLast().op("uuid_ops")),
	foreignKey({
			columns: [table.partnerId],
			foreignColumns: [partners.id],
			name: "FK_purchase_lines_partners_partner_id"
		}).onDelete("restrict"),
	foreignKey({
			columns: [table.revisionId],
			foreignColumns: [purchaseDocumentRevisions.id],
			name: "FK_purchase_lines_purchase_document_revisions_revision_id"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.specId],
			foreignColumns: [specs.id],
			name: "FK_purchase_lines_specs_spec_id"
		}).onDelete("restrict"),
	foreignKey({
			columns: [table.taxCategoryId],
			foreignColumns: [taxCategories.id],
			name: "FK_purchase_lines_tax_categories_tax_category_id"
		}).onDelete("restrict"),
	foreignKey({
			columns: [table.appliedUnitPriceId],
			foreignColumns: [unitPriceExceptions.id],
			name: "FK_purchase_lines_unit_price_exceptions_applied_unit_price_id"
		}).onDelete("restrict"),
]);

export const purchaseLineAuxiliaries = pgTable("purchase_line_auxiliaries", {
	id: uuid().primaryKey().notNull(),
	lineId: uuid("line_id").notNull(),
	auxiliaryQuantityTypeId: uuid("auxiliary_quantity_type_id").notNull(),
	nameSnapshot: varchar("name_snapshot", { length: 80 }).notNull(),
	unitNameSnapshot: varchar("unit_name_snapshot", { length: 40 }).notNull(),
	quantity: numeric({ precision: 18, scale:  4 }).notNull(),
}, (table) => [
	index("IX_purchase_line_auxiliaries_auxiliary_quantity_type_id").using("btree", table.auxiliaryQuantityTypeId.asc().nullsLast().op("uuid_ops")),
	index("IX_purchase_line_auxiliaries_line_id").using("btree", table.lineId.asc().nullsLast().op("uuid_ops")),
	foreignKey({
			columns: [table.auxiliaryQuantityTypeId],
			foreignColumns: [auxiliaryQuantityTypes.id],
			name: "FK_purchase_line_auxiliaries_auxiliary_quantity_types_auxiliar~"
		}).onDelete("restrict"),
	foreignKey({
			columns: [table.lineId],
			foreignColumns: [purchaseLines.id],
			name: "FK_purchase_line_auxiliaries_purchase_lines_line_id"
		}).onDelete("cascade"),
]);

export const salesDocuments = pgTable("sales_documents", {
	id: uuid().primaryKey().notNull(),
	documentNumber: varchar("document_number", { length: 32 }).notNull(),
	currentSettlementUnitId: uuid("current_settlement_unit_id"),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).notNull(),
}, (table) => [
	index("IX_sales_documents_current_settlement_unit_id").using("btree", table.currentSettlementUnitId.asc().nullsLast().op("uuid_ops")),
	uniqueIndex("IX_sales_documents_document_number").using("btree", table.documentNumber.asc().nullsLast().op("text_ops")),
	foreignKey({
			columns: [table.currentSettlementUnitId],
			foreignColumns: [settlementUnits.id],
			name: "FK_sales_documents_settlement_units_current_settlement_unit_id"
		}).onDelete("set null"),
]);

export const salesDocumentRevisions = pgTable("sales_document_revisions", {
	id: uuid().primaryKey().notNull(),
	documentId: uuid("document_id").notNull(),
	revisionNumber: integer("revision_number").notNull(),
	isLatest: boolean("is_latest").notNull(),
	isVoid: boolean("is_void").notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).notNull(),
	salesDate: date("sales_date").notNull(),
	customerId: uuid("customer_id").notNull(),
	defaultTaxCategoryId: uuid("default_tax_category_id").notNull(),
	roundingMethod: smallint("rounding_method").notNull(),
	memo: varchar({ length: 2000 }),
	taxExcludedTotal: integer("tax_excluded_total").notNull(),
	shippingStatus: smallint("shipping_status").notNull(),
	internalMemo: varchar("internal_memo", { length: 2000 }),
}, (table) => [
	index("IX_sales_document_revisions_customer_id").using("btree", table.customerId.asc().nullsLast().op("uuid_ops")),
	index("IX_sales_document_revisions_default_tax_category_id").using("btree", table.defaultTaxCategoryId.asc().nullsLast().op("uuid_ops")),
	uniqueIndex("IX_sales_document_revisions_document_id_revision_number").using("btree", table.documentId.asc().nullsLast().op("int4_ops"), table.revisionNumber.asc().nullsLast().op("uuid_ops")),
	uniqueIndex("ix_sales_document_revisions_latest").using("btree", table.documentId.asc().nullsLast().op("uuid_ops")).where(sql`(is_latest = true)`),
	foreignKey({
			columns: [table.customerId],
			foreignColumns: [partners.id],
			name: "FK_sales_document_revisions_partners_customer_id"
		}).onDelete("restrict"),
	foreignKey({
			columns: [table.documentId],
			foreignColumns: [salesDocuments.id],
			name: "FK_sales_document_revisions_sales_documents_document_id"
		}).onDelete("restrict"),
	foreignKey({
			columns: [table.defaultTaxCategoryId],
			foreignColumns: [taxCategories.id],
			name: "FK_sales_document_revisions_tax_categories_default_tax_categor~"
		}).onDelete("restrict"),
]);

export const salesLines = pgTable("sales_lines", {
	id: uuid().primaryKey().notNull(),
	revisionId: uuid("revision_id").notNull(),
	sortOrder: integer("sort_order").notNull(),
	specId: uuid("spec_id").notNull(),
	sourcePartnerId: uuid("source_partner_id"),
	quantity: numeric({ precision: 18, scale:  4 }).notNull(),
	unitPrice: numeric("unit_price").notNull(),
	appliedUnitPriceId: uuid("applied_unit_price_id"),
	applySurcharge: boolean("apply_surcharge").notNull(),
	surchargeUnitPrice: integer("surcharge_unit_price").notNull(),
	appliedSurchargeTypeId: uuid("applied_surcharge_type_id"),
	surchargeNameSnapshot: varchar("surcharge_name_snapshot", { length: 80 }),
	lineAmount: integer("line_amount").notNull(),
	surchargeAmount: integer("surcharge_amount").notNull(),
	taxCategoryId: uuid("tax_category_id").notNull(),
	memo: varchar({ length: 2000 }),
	internalMemo: varchar("internal_memo", { length: 2000 }),
	unitPriceTaxMode: smallint("unit_price_tax_mode").default(0).notNull(),
}, (table) => [
	index("IX_sales_lines_applied_surcharge_type_id").using("btree", table.appliedSurchargeTypeId.asc().nullsLast().op("uuid_ops")),
	index("IX_sales_lines_applied_unit_price_id").using("btree", table.appliedUnitPriceId.asc().nullsLast().op("uuid_ops")),
	index("IX_sales_lines_revision_id_sort_order").using("btree", table.revisionId.asc().nullsLast().op("int4_ops"), table.sortOrder.asc().nullsLast().op("uuid_ops")),
	index("IX_sales_lines_source_partner_id").using("btree", table.sourcePartnerId.asc().nullsLast().op("uuid_ops")),
	index("IX_sales_lines_spec_id").using("btree", table.specId.asc().nullsLast().op("uuid_ops")),
	index("IX_sales_lines_tax_category_id").using("btree", table.taxCategoryId.asc().nullsLast().op("uuid_ops")),
	foreignKey({
			columns: [table.appliedSurchargeTypeId],
			foreignColumns: [surchargeTypes.id],
			name: "FK_sales_lines_surcharge_types_applied_surcharge_type_id"
		}).onDelete("restrict"),
	foreignKey({
			columns: [table.taxCategoryId],
			foreignColumns: [taxCategories.id],
			name: "FK_sales_lines_tax_categories_tax_category_id"
		}).onDelete("restrict"),
	foreignKey({
			columns: [table.appliedUnitPriceId],
			foreignColumns: [unitPriceExceptions.id],
			name: "FK_sales_lines_unit_price_exceptions_applied_unit_price_id"
		}).onDelete("restrict"),
	foreignKey({
			columns: [table.sourcePartnerId],
			foreignColumns: [partners.id],
			name: "FK_sales_lines_partners_source_partner_id"
		}).onDelete("restrict"),
	foreignKey({
			columns: [table.revisionId],
			foreignColumns: [salesDocumentRevisions.id],
			name: "FK_sales_lines_sales_document_revisions_revision_id"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.specId],
			foreignColumns: [specs.id],
			name: "FK_sales_lines_specs_spec_id"
		}).onDelete("restrict"),
]);

export const salesLineAuxiliaries = pgTable("sales_line_auxiliaries", {
	id: uuid().primaryKey().notNull(),
	lineId: uuid("line_id").notNull(),
	auxiliaryQuantityTypeId: uuid("auxiliary_quantity_type_id").notNull(),
	nameSnapshot: varchar("name_snapshot", { length: 80 }).notNull(),
	unitNameSnapshot: varchar("unit_name_snapshot", { length: 40 }).notNull(),
	quantity: numeric({ precision: 18, scale:  4 }).notNull(),
}, (table) => [
	index("IX_sales_line_auxiliaries_auxiliary_quantity_type_id").using("btree", table.auxiliaryQuantityTypeId.asc().nullsLast().op("uuid_ops")),
	index("IX_sales_line_auxiliaries_line_id").using("btree", table.lineId.asc().nullsLast().op("uuid_ops")),
	foreignKey({
			columns: [table.auxiliaryQuantityTypeId],
			foreignColumns: [auxiliaryQuantityTypes.id],
			name: "FK_sales_line_auxiliaries_auxiliary_quantity_types_auxiliary_q~"
		}).onDelete("restrict"),
	foreignKey({
			columns: [table.lineId],
			foreignColumns: [salesLines.id],
			name: "FK_sales_line_auxiliaries_sales_lines_line_id"
		}).onDelete("cascade"),
]);

export const settlementUnits = pgTable("settlement_units", {
	id: uuid().primaryKey().notNull(),
	kind: smallint().notNull(),
	unitNumber: varchar("unit_number", { length: 32 }).notNull(),
	hasBeenFullySettled: boolean("has_been_fully_settled").notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).notNull(),
}, (table) => [
	uniqueIndex("IX_settlement_units_unit_number").using("btree", table.unitNumber.asc().nullsLast().op("text_ops")),
]);

export const settlementUnitRevisions = pgTable("settlement_unit_revisions", {
	id: uuid().primaryKey().notNull(),
	unitId: uuid("unit_id").notNull(),
	revisionNumber: integer("revision_number").notNull(),
	isLatest: boolean("is_latest").notNull(),
	isVoid: boolean("is_void").notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).notNull(),
	partnerId: uuid("partner_id").notNull(),
	name: varchar({ length: 200 }).notNull(),
	issueDate: date("issue_date").notNull(),
	memo: varchar({ length: 2000 }),
	deliveryStatus: smallint("delivery_status").notNull(),
	reconciliationStatus: smallint("reconciliation_status").notNull(),
	cashProgress: smallint("cash_progress").notNull(),
	documentsTotalExcludingTax: integer("documents_total_excluding_tax").notNull(),
	adjustmentsTotalExcludingTax: integer("adjustments_total_excluding_tax").notNull(),
	taxTotal: integer("tax_total").notNull(),
	clearingAmount: integer("clearing_amount").notNull(),
	offsetAmount: integer("offset_amount").notNull(),
	carryoverAmount: integer("carryover_amount").notNull(),
	targetAmount: integer("target_amount").notNull(),
	allocatedCashTotal: integer("allocated_cash_total").notNull(),
	difference: integer().notNull(),
	transferDueDate: date("transfer_due_date"),
	internalMemo: varchar("internal_memo", { length: 2000 }),
	sealChoice: integer("seal_choice").default(0).notNull(),
}, (table) => [
	index("IX_settlement_unit_revisions_partner_id").using("btree", table.partnerId.asc().nullsLast().op("uuid_ops")),
	uniqueIndex("IX_settlement_unit_revisions_unit_id_revision_number").using("btree", table.unitId.asc().nullsLast().op("int4_ops"), table.revisionNumber.asc().nullsLast().op("uuid_ops")),
	uniqueIndex("ix_settlement_unit_revisions_latest").using("btree", table.unitId.asc().nullsLast().op("uuid_ops")).where(sql`(is_latest = true)`),
	foreignKey({
			columns: [table.partnerId],
			foreignColumns: [partners.id],
			name: "FK_settlement_unit_revisions_partners_partner_id"
		}).onDelete("restrict"),
	foreignKey({
			columns: [table.unitId],
			foreignColumns: [settlementUnits.id],
			name: "FK_settlement_unit_revisions_settlement_units_unit_id"
		}).onDelete("restrict"),
	check("ck_settlement_unit_revisions_transfer_due_date", sql`(transfer_due_date IS NULL) OR (transfer_due_date >= issue_date)`),
]);

export const settlementUnitDocumentRefs = pgTable("settlement_unit_document_refs", {
	id: uuid().primaryKey().notNull(),
	revisionId: uuid("revision_id").notNull(),
	purchaseDocumentId: uuid("purchase_document_id"),
	purchaseDocumentRevisionId: uuid("purchase_document_revision_id"),
	salesDocumentId: uuid("sales_document_id"),
	salesDocumentRevisionId: uuid("sales_document_revision_id"),
}, (table) => [
	index("IX_settlement_unit_document_refs_purchase_document_id").using("btree", table.purchaseDocumentId.asc().nullsLast().op("uuid_ops")),
	index("IX_settlement_unit_document_refs_purchase_document_revision_id").using("btree", table.purchaseDocumentRevisionId.asc().nullsLast().op("uuid_ops")),
	index("IX_settlement_unit_document_refs_revision_id").using("btree", table.revisionId.asc().nullsLast().op("uuid_ops")),
	index("IX_settlement_unit_document_refs_sales_document_id").using("btree", table.salesDocumentId.asc().nullsLast().op("uuid_ops")),
	index("IX_settlement_unit_document_refs_sales_document_revision_id").using("btree", table.salesDocumentRevisionId.asc().nullsLast().op("uuid_ops")),
	foreignKey({
			columns: [table.purchaseDocumentRevisionId],
			foreignColumns: [purchaseDocumentRevisions.id],
			name: "FK_settlement_unit_document_refs_purchase_document_revisions_p~"
		}).onDelete("restrict"),
	foreignKey({
			columns: [table.purchaseDocumentId],
			foreignColumns: [purchaseDocuments.id],
			name: "FK_settlement_unit_document_refs_purchase_documents_purchase_d~"
		}).onDelete("restrict"),
	foreignKey({
			columns: [table.salesDocumentRevisionId],
			foreignColumns: [salesDocumentRevisions.id],
			name: "FK_settlement_unit_document_refs_sales_document_revisions_sale~"
		}).onDelete("restrict"),
	foreignKey({
			columns: [table.salesDocumentId],
			foreignColumns: [salesDocuments.id],
			name: "FK_settlement_unit_document_refs_sales_documents_sales_documen~"
		}).onDelete("restrict"),
	foreignKey({
			columns: [table.revisionId],
			foreignColumns: [settlementUnitRevisions.id],
			name: "FK_settlement_unit_document_refs_settlement_unit_revisions_rev~"
		}).onDelete("cascade"),
	check("ck_settlement_unit_document_refs_one_side", sql`((purchase_document_id IS NOT NULL) AND (purchase_document_revision_id IS NOT NULL) AND (sales_document_id IS NULL) AND (sales_document_revision_id IS NULL)) OR ((sales_document_id IS NOT NULL) AND (sales_document_revision_id IS NOT NULL) AND (purchase_document_id IS NULL) AND (purchase_document_revision_id IS NULL))`),
]);

export const settlementUnitLines = pgTable("settlement_unit_lines", {
	id: uuid().primaryKey().notNull(),
	revisionId: uuid("revision_id").notNull(),
	sortOrder: integer("sort_order").notNull(),
	name: varchar({ length: 200 }).notNull(),
	quantity: numeric({ precision: 18, scale:  4 }).notNull(),
	measureUnitId: uuid("measure_unit_id"),
	unitName: varchar("unit_name", { length: 40 }).notNull(),
	unitPrice: numeric("unit_price").notNull(),
	sign: smallint().notNull(),
	amountExcludingTax: integer("amount_excluding_tax").notNull(),
	taxCategoryId: uuid("tax_category_id").notNull(),
	memo: varchar({ length: 2000 }),
	specId: uuid("spec_id"),
	unitPriceTaxMode: smallint("unit_price_tax_mode").default(0).notNull(),
}, (table) => [
	index("IX_settlement_unit_lines_measure_unit_id").using("btree", table.measureUnitId.asc().nullsLast().op("uuid_ops")),
	index("IX_settlement_unit_lines_revision_id_sort_order").using("btree", table.revisionId.asc().nullsLast().op("int4_ops"), table.sortOrder.asc().nullsLast().op("uuid_ops")),
	index("IX_settlement_unit_lines_spec_id").using("btree", table.specId.asc().nullsLast().op("uuid_ops")),
	index("IX_settlement_unit_lines_tax_category_id").using("btree", table.taxCategoryId.asc().nullsLast().op("uuid_ops")),
	foreignKey({
			columns: [table.revisionId],
			foreignColumns: [settlementUnitRevisions.id],
			name: "FK_settlement_unit_lines_settlement_unit_revisions_revision_id"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.taxCategoryId],
			foreignColumns: [taxCategories.id],
			name: "FK_settlement_unit_lines_tax_categories_tax_category_id"
		}).onDelete("restrict"),
	foreignKey({
			columns: [table.measureUnitId],
			foreignColumns: [units.id],
			name: "FK_settlement_unit_lines_units_measure_unit_id"
		}).onDelete("restrict"),
	foreignKey({
			columns: [table.specId],
			foreignColumns: [specs.id],
			name: "FK_settlement_unit_lines_specs_spec_id"
		}).onDelete("restrict"),
]);

export const settlementUnitTaxBuckets = pgTable("settlement_unit_tax_buckets", {
	id: uuid().primaryKey().notNull(),
	revisionId: uuid("revision_id").notNull(),
	taxCategoryId: uuid("tax_category_id").notNull(),
	nameSnapshot: varchar("name_snapshot", { length: 80 }).notNull(),
	ratePercent: numeric("rate_percent", { precision: 5, scale:  2 }).notNull(),
	taxExcluded: integer("tax_excluded").notNull(),
	taxAmount: integer("tax_amount").notNull(),
	taxIncluded: integer("tax_included").default(0).notNull(),
}, (table) => [
	uniqueIndex("IX_settlement_unit_tax_buckets_revision_id_tax_category_id_rat~").using("btree", table.revisionId.asc().nullsLast().op("numeric_ops"), table.taxCategoryId.asc().nullsLast().op("numeric_ops"), table.ratePercent.asc().nullsLast().op("uuid_ops")),
	index("IX_settlement_unit_tax_buckets_tax_category_id").using("btree", table.taxCategoryId.asc().nullsLast().op("uuid_ops")),
	foreignKey({
			columns: [table.revisionId],
			foreignColumns: [settlementUnitRevisions.id],
			name: "FK_settlement_unit_tax_buckets_settlement_unit_revisions_revis~"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.taxCategoryId],
			foreignColumns: [taxCategories.id],
			name: "FK_settlement_unit_tax_buckets_tax_categories_tax_category_id"
		}).onDelete("restrict"),
]);

export const settlementPrintMergeMembers = pgTable("settlement_print_merge_members", {
	id: uuid().primaryKey().notNull(),
	groupId: uuid("group_id").notNull(),
	documentId: uuid("document_id").notNull(),
	lineId: uuid("line_id").notNull(),
	specId: uuid("spec_id").notNull(),
	sourcePartnerId: uuid("source_partner_id"),
}, (table) => [
	index("IX_settlement_print_merge_members_group_id").using("btree", table.groupId.asc().nullsLast().op("uuid_ops")),
	uniqueIndex("IX_settlement_print_merge_members_group_id_document_id_line_id").using("btree", table.groupId.asc().nullsLast().op("uuid_ops"), table.documentId.asc().nullsLast().op("uuid_ops"), table.lineId.asc().nullsLast().op("uuid_ops")),
	index("IX_settlement_print_merge_members_source_partner_id").using("btree", table.sourcePartnerId.asc().nullsLast().op("uuid_ops")),
	index("IX_settlement_print_merge_members_spec_id").using("btree", table.specId.asc().nullsLast().op("uuid_ops")),
	foreignKey({
			columns: [table.sourcePartnerId],
			foreignColumns: [partners.id],
			name: "FK_settlement_print_merge_members_partners_source_partner_id"
		}).onDelete("restrict"),
	foreignKey({
			columns: [table.groupId],
			foreignColumns: [settlementPrintMergeGroups.id],
			name: "FK_settlement_print_merge_members_settlement_print_merge_group~"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.specId],
			foreignColumns: [specs.id],
			name: "FK_settlement_print_merge_members_specs_spec_id"
		}).onDelete("restrict"),
]);

export const settlementEntries = pgTable("settlement_entries", {
	id: uuid().primaryKey().notNull(),
	kind: smallint().notNull(),
	entryDate: date("entry_date").notNull(),
	primaryPartnerId: uuid("primary_partner_id").notNull(),
	memo: varchar({ length: 2000 }),
	amount: integer().notNull(),
	isCancelled: boolean("is_cancelled").notNull(),
	receivableUnitId: uuid("receivable_unit_id"),
	payableUnitId: uuid("payable_unit_id"),
	carryoverFromUnitId: uuid("carryover_from_unit_id"),
	carryoverToUnitId: uuid("carryover_to_unit_id"),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).notNull(),
	cancelledAt: timestamp("cancelled_at", { withTimezone: true, mode: 'string' }),
	replacesEntryId: uuid("replaces_entry_id"),
}, (table) => [
	index("IX_settlement_entries_carryover_from_unit_id").using("btree", table.carryoverFromUnitId.asc().nullsLast().op("uuid_ops")),
	index("IX_settlement_entries_carryover_to_unit_id").using("btree", table.carryoverToUnitId.asc().nullsLast().op("uuid_ops")),
	index("IX_settlement_entries_entry_date").using("btree", table.entryDate.asc().nullsLast().op("date_ops")),
	index("IX_settlement_entries_payable_unit_id").using("btree", table.payableUnitId.asc().nullsLast().op("uuid_ops")),
	index("IX_settlement_entries_primary_partner_id").using("btree", table.primaryPartnerId.asc().nullsLast().op("uuid_ops")),
	index("IX_settlement_entries_receivable_unit_id").using("btree", table.receivableUnitId.asc().nullsLast().op("uuid_ops")),
	index("IX_settlement_entries_replaces_entry_id").using("btree", table.replacesEntryId.asc().nullsLast().op("uuid_ops")),
	foreignKey({
			columns: [table.primaryPartnerId],
			foreignColumns: [partners.id],
			name: "FK_settlement_entries_partners_primary_partner_id"
		}).onDelete("restrict"),
	foreignKey({
			columns: [table.carryoverFromUnitId],
			foreignColumns: [settlementUnits.id],
			name: "FK_settlement_entries_settlement_units_carryover_from_unit_id"
		}).onDelete("restrict"),
	foreignKey({
			columns: [table.carryoverToUnitId],
			foreignColumns: [settlementUnits.id],
			name: "FK_settlement_entries_settlement_units_carryover_to_unit_id"
		}).onDelete("restrict"),
	foreignKey({
			columns: [table.payableUnitId],
			foreignColumns: [settlementUnits.id],
			name: "FK_settlement_entries_settlement_units_payable_unit_id"
		}).onDelete("restrict"),
	foreignKey({
			columns: [table.receivableUnitId],
			foreignColumns: [settlementUnits.id],
			name: "FK_settlement_entries_settlement_units_receivable_unit_id"
		}).onDelete("restrict"),
	foreignKey({
			columns: [table.replacesEntryId],
			foreignColumns: [table.id],
			name: "FK_settlement_entries_settlement_entries_replaces_entry_id"
		}).onDelete("restrict"),
]);

export const settlementAllocations = pgTable("settlement_allocations", {
	id: uuid().primaryKey().notNull(),
	entryId: uuid("entry_id").notNull(),
	receivableUnitId: uuid("receivable_unit_id"),
	payableUnitId: uuid("payable_unit_id"),
	amount: integer().notNull(),
	isCancelled: boolean("is_cancelled").notNull(),
	allocationDate: date("allocation_date").default(sql`'-infinity'`).notNull(),
	cancelledAt: timestamp("cancelled_at", { withTimezone: true, mode: 'string' }),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).default(sql`'-infinity'`).notNull(),
}, (table) => [
	index("ix_settlement_allocations_active_entry").using("btree", table.entryId.asc().nullsLast().op("uuid_ops")).where(sql`(is_cancelled = false)`),
	index("ix_settlement_allocations_active_payable").using("btree", table.payableUnitId.asc().nullsLast().op("uuid_ops")).where(sql`((is_cancelled = false) AND (payable_unit_id IS NOT NULL))`),
	index("ix_settlement_allocations_active_receivable").using("btree", table.receivableUnitId.asc().nullsLast().op("uuid_ops")).where(sql`((is_cancelled = false) AND (receivable_unit_id IS NOT NULL))`),
	index("ix_settlement_allocations_entry_id").using("btree", table.entryId.asc().nullsLast().op("uuid_ops")),
	index("ix_settlement_allocations_payable_unit_id").using("btree", table.payableUnitId.asc().nullsLast().op("uuid_ops")),
	index("ix_settlement_allocations_receivable_unit_id").using("btree", table.receivableUnitId.asc().nullsLast().op("uuid_ops")),
	foreignKey({
			columns: [table.entryId],
			foreignColumns: [settlementEntries.id],
			name: "FK_settlement_allocations_settlement_entries_entry_id"
		}).onDelete("restrict"),
	foreignKey({
			columns: [table.payableUnitId],
			foreignColumns: [settlementUnits.id],
			name: "FK_settlement_allocations_settlement_units_payable_unit_id"
		}).onDelete("restrict"),
	foreignKey({
			columns: [table.receivableUnitId],
			foreignColumns: [settlementUnits.id],
			name: "FK_settlement_allocations_settlement_units_receivable_unit_id"
		}).onDelete("restrict"),
	check("ck_settlement_allocations_amount_positive", sql`amount > 0`),
	check("ck_settlement_allocations_one_side", sql`((receivable_unit_id IS NOT NULL) AND (payable_unit_id IS NULL)) OR ((receivable_unit_id IS NULL) AND (payable_unit_id IS NOT NULL))`),
]);

export const settlementRefundAllocations = pgTable("settlement_refund_allocations", {
	id: uuid().primaryKey().notNull(),
	sourceEntryId: uuid("source_entry_id").notNull(),
	refundEntryId: uuid("refund_entry_id").notNull(),
	amount: integer().notNull(),
	isCancelled: boolean("is_cancelled").notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).notNull(),
	cancelledAt: timestamp("cancelled_at", { withTimezone: true, mode: 'string' }),
}, (table) => [
	index("ix_settlement_refund_allocations_active_refund").using("btree", table.refundEntryId.asc().nullsLast().op("uuid_ops")).where(sql`(is_cancelled = false)`),
	index("ix_settlement_refund_allocations_active_source").using("btree", table.sourceEntryId.asc().nullsLast().op("uuid_ops")).where(sql`(is_cancelled = false)`),
	index("ix_settlement_refund_allocations_refund_entry_id").using("btree", table.refundEntryId.asc().nullsLast().op("uuid_ops")),
	index("ix_settlement_refund_allocations_source_entry_id").using("btree", table.sourceEntryId.asc().nullsLast().op("uuid_ops")),
	foreignKey({
			columns: [table.refundEntryId],
			foreignColumns: [settlementEntries.id],
			name: "FK_settlement_refund_allocations_settlement_entries_refund_ent~"
		}).onDelete("restrict"),
	foreignKey({
			columns: [table.sourceEntryId],
			foreignColumns: [settlementEntries.id],
			name: "FK_settlement_refund_allocations_settlement_entries_source_ent~"
		}).onDelete("restrict"),
	check("ck_settlement_refund_allocations_amount_positive", sql`amount > 0`),
	check("ck_settlement_refund_allocations_distinct_entries", sql`source_entry_id <> refund_entry_id`),
]);

export const settlementOffsetGenerations = pgTable("settlement_offset_generations", {
	id: uuid().primaryKey().notNull(),
	entryId: uuid("entry_id").notNull(),
	generationNumber: integer("generation_number").notNull(),
	amount: integer().notNull(),
	isLatest: boolean("is_latest").notNull(),
}, (table) => [
	uniqueIndex("IX_settlement_offset_generations_entry_id_generation_number").using("btree", table.entryId.asc().nullsLast().op("int4_ops"), table.generationNumber.asc().nullsLast().op("int4_ops")),
	uniqueIndex("ix_settlement_offset_generations_latest").using("btree", table.entryId.asc().nullsLast().op("uuid_ops")).where(sql`(is_latest = true)`),
	foreignKey({
			columns: [table.entryId],
			foreignColumns: [settlementEntries.id],
			name: "FK_settlement_offset_generations_settlement_entries_entry_id"
		}).onDelete("restrict"),
]);

export const inventoryAdjustments = pgTable("inventory_adjustments", {
	id: uuid().primaryKey().notNull(),
	specId: uuid("spec_id").notNull(),
	partnerId: uuid("partner_id"),
	quantityBefore: numeric("quantity_before", { precision: 18, scale:  4 }).notNull(),
	quantityAfter: numeric("quantity_after", { precision: 18, scale:  4 }).notNull(),
	quantityDelta: numeric("quantity_delta", { precision: 18, scale:  4 }).notNull(),
	reason: smallint().notNull(),
	memo: varchar({ length: 2000 }),
	occurredAt: timestamp("occurred_at", { withTimezone: true, mode: 'string' }).notNull(),
}, (table) => [
	index("IX_inventory_adjustments_occurred_at").using("btree", table.occurredAt.asc().nullsLast().op("timestamptz_ops")),
	index("IX_inventory_adjustments_partner_id").using("btree", table.partnerId.asc().nullsLast().op("uuid_ops")),
	index("IX_inventory_adjustments_spec_id").using("btree", table.specId.asc().nullsLast().op("uuid_ops")),
	foreignKey({
			columns: [table.partnerId],
			foreignColumns: [partners.id],
			name: "FK_inventory_adjustments_partners_partner_id"
		}).onDelete("restrict"),
	foreignKey({
			columns: [table.specId],
			foreignColumns: [specs.id],
			name: "FK_inventory_adjustments_specs_spec_id"
		}).onDelete("restrict"),
]);

export const inventoryAdjustmentAuxiliaries = pgTable("inventory_adjustment_auxiliaries", {
	id: uuid().primaryKey().notNull(),
	inventoryAdjustmentId: uuid("inventory_adjustment_id").notNull(),
	auxiliaryQuantityTypeId: uuid("auxiliary_quantity_type_id").notNull(),
	nameSnapshot: varchar("name_snapshot", { length: 80 }).notNull(),
	unitNameSnapshot: varchar("unit_name_snapshot", { length: 40 }).notNull(),
	quantityBefore: numeric("quantity_before", { precision: 18, scale:  4 }).notNull(),
	quantityAfter: numeric("quantity_after", { precision: 18, scale:  4 }).notNull(),
	quantityDelta: numeric("quantity_delta", { precision: 18, scale:  4 }).notNull(),
}, (table) => [
	index("IX_inventory_adjustment_auxiliaries_auxiliary_quantity_type_id").using("btree", table.auxiliaryQuantityTypeId.asc().nullsLast().op("uuid_ops")),
	uniqueIndex("IX_inventory_adjustment_auxiliaries_inventory_adjustment_id_au~").using("btree", table.inventoryAdjustmentId.asc().nullsLast().op("uuid_ops"), table.auxiliaryQuantityTypeId.asc().nullsLast().op("uuid_ops")),
	foreignKey({
			columns: [table.auxiliaryQuantityTypeId],
			foreignColumns: [auxiliaryQuantityTypes.id],
			name: "FK_inventory_adjustment_auxiliaries_auxiliary_quantity_types_a~"
		}).onDelete("restrict"),
	foreignKey({
			columns: [table.inventoryAdjustmentId],
			foreignColumns: [inventoryAdjustments.id],
			name: "FK_inventory_adjustment_auxiliaries_inventory_adjustments_inve~"
		}).onDelete("cascade"),
]);

export const editLogs = pgTable("edit_logs", {
	id: uuid().primaryKey().notNull(),
	occurredAt: timestamp("occurred_at", { withTimezone: true, mode: 'string' }).notNull(),
	targetSummary: varchar("target_summary", { length: 400 }).notNull(),
	beforeSummary: varchar("before_summary", { length: 2000 }).notNull(),
	afterSummary: varchar("after_summary", { length: 2000 }).notNull(),
	action: smallint().notNull(),
}, (table) => [
	index("IX_edit_logs_occurred_at").using("btree", table.occurredAt.asc().nullsLast().op("timestamptz_ops")),
]);

export const editPresences = pgTable("edit_presences", {
	id: uuid().primaryKey().notNull(),
	targetType: varchar("target_type", { length: 64 }).notNull(),
	targetId: uuid("target_id").notNull(),
	machineId: varchar("machine_id", { length: 128 }).notNull(),
	lastHeartbeatAt: timestamp("last_heartbeat_at", { withTimezone: true, mode: 'string' }).notNull(),
}, (table) => [
	index("IX_edit_presences_last_heartbeat_at").using("btree", table.lastHeartbeatAt.asc().nullsLast().op("timestamptz_ops")),
	uniqueIndex("IX_edit_presences_target_type_target_id_machine_id").using("btree", table.targetType.asc().nullsLast().op("text_ops"), table.targetId.asc().nullsLast().op("uuid_ops"), table.machineId.asc().nullsLast().op("uuid_ops")),
]);

export const numberSequences = pgTable("number_sequences", {
	id: uuid().primaryKey().notNull(),
	scope: varchar({ length: 8 }).notNull(),
	period: varchar({ length: 6 }).notNull(),
	lastValue: integer("last_value").notNull(),
}, (table) => [
	uniqueIndex("IX_number_sequences_scope_period").using("btree", table.scope.asc().nullsLast().op("text_ops"), table.period.asc().nullsLast().op("text_ops")),
]);

export const backupHistory = pgTable("backup_history", {
	id: uuid().primaryKey().notNull(),
	startedAt: timestamp("started_at", { withTimezone: true, mode: 'string' }).notNull(),
	finishedAt: timestamp("finished_at", { withTimezone: true, mode: 'string' }),
	status: smallint().notNull(),
	filePath: varchar("file_path", { length: 2000 }),
	errorMessage: varchar("error_message", { length: 2000 }),
	machineId: varchar("machine_id", { length: 128 }).notNull(),
	schemaMigrationId: varchar("schema_migration_id", { length: 128 }),
}, (table) => [
	index("IX_backup_history_started_at").using("btree", table.startedAt.asc().nullsLast().op("timestamptz_ops")),
]);
export const inventoryBalances = pgMaterializedView("inventory_balances", {	specId: uuid("spec_id"),
	partnerId: uuid("partner_id"),
	quantity: numeric(),
}).as(sql`WITH contrib AS ( SELECT pl.spec_id, CASE WHEN ic.split_inventory_by_supplier THEN pl.partner_id ELSE NULL::uuid END AS partner_id, pl.inbound_quantity AS quantity FROM purchase_lines pl JOIN purchase_document_revisions pr ON pr.id = pl.revision_id JOIN specs s ON s.id = pl.spec_id JOIN items i ON i.id = s.item_id JOIN item_categories ic ON ic.id = i.category_id WHERE pr.is_latest AND NOT pr.is_void AND ic.tracks_inventory UNION ALL SELECT sl.spec_id, CASE WHEN ic.split_inventory_by_supplier THEN sl.source_partner_id ELSE NULL::uuid END AS "case", - sl.quantity FROM sales_lines sl JOIN sales_document_revisions sr ON sr.id = sl.revision_id JOIN specs s ON s.id = sl.spec_id JOIN items i ON i.id = s.item_id JOIN item_categories ic ON ic.id = i.category_id WHERE sr.is_latest AND NOT sr.is_void AND ic.tracks_inventory UNION ALL SELECT ia.spec_id, CASE WHEN ic.split_inventory_by_supplier THEN ia.partner_id ELSE NULL::uuid END AS "case", ia.quantity_delta FROM inventory_adjustments ia JOIN specs s ON s.id = ia.spec_id JOIN items i ON i.id = s.item_id JOIN item_categories ic ON ic.id = i.category_id WHERE ic.tracks_inventory ) SELECT spec_id, partner_id, sum(quantity) AS quantity FROM contrib GROUP BY spec_id, partner_id`);

export const inventoryBalanceAuxiliaries = pgMaterializedView("inventory_balance_auxiliaries", {	specId: uuid("spec_id"),
	partnerId: uuid("partner_id"),
	auxiliaryQuantityTypeId: uuid("auxiliary_quantity_type_id"),
	nameSnapshot: text("name_snapshot"),
	unitNameSnapshot: text("unit_name_snapshot"),
	quantity: numeric(),
}).as(sql`WITH contrib AS ( SELECT pl.spec_id, CASE WHEN ic.split_inventory_by_supplier THEN pl.partner_id ELSE NULL::uuid END AS partner_id, pla.auxiliary_quantity_type_id, pla.name_snapshot, pla.unit_name_snapshot, pla.quantity FROM purchase_line_auxiliaries pla JOIN purchase_lines pl ON pl.id = pla.line_id JOIN purchase_document_revisions pr ON pr.id = pl.revision_id JOIN specs s ON s.id = pl.spec_id JOIN items i ON i.id = s.item_id JOIN item_categories ic ON ic.id = i.category_id WHERE pr.is_latest AND NOT pr.is_void AND ic.tracks_inventory AND pla.quantity <> 0::numeric UNION ALL SELECT sl.spec_id, CASE WHEN ic.split_inventory_by_supplier THEN sl.source_partner_id ELSE NULL::uuid END AS "case", sla.auxiliary_quantity_type_id, sla.name_snapshot, sla.unit_name_snapshot, - sla.quantity FROM sales_line_auxiliaries sla JOIN sales_lines sl ON sl.id = sla.line_id JOIN sales_document_revisions sr ON sr.id = sl.revision_id JOIN specs s ON s.id = sl.spec_id JOIN items i ON i.id = s.item_id JOIN item_categories ic ON ic.id = i.category_id WHERE sr.is_latest AND NOT sr.is_void AND ic.tracks_inventory AND sla.quantity <> 0::numeric UNION ALL SELECT ia.spec_id, CASE WHEN ic.split_inventory_by_supplier THEN ia.partner_id ELSE NULL::uuid END AS "case", iaa.auxiliary_quantity_type_id, iaa.name_snapshot, iaa.unit_name_snapshot, iaa.quantity_delta FROM inventory_adjustment_auxiliaries iaa JOIN inventory_adjustments ia ON ia.id = iaa.inventory_adjustment_id JOIN specs s ON s.id = ia.spec_id JOIN items i ON i.id = s.item_id JOIN item_categories ic ON ic.id = i.category_id WHERE ic.tracks_inventory AND iaa.quantity_delta <> 0::numeric ) SELECT spec_id, partner_id, auxiliary_quantity_type_id, max(name_snapshot::text) AS name_snapshot, max(unit_name_snapshot::text) AS unit_name_snapshot, sum(quantity) AS quantity FROM contrib GROUP BY spec_id, partner_id, auxiliary_quantity_type_id HAVING sum(quantity) <> 0::numeric`);

export const mvPartnerActivitySummaries = pgMaterializedView("mv_partner_activity_summaries", {	partnerId: uuid("partner_id"),
	partnerName: varchar("partner_name", { length: 200 }),
	isSupplier: boolean("is_supplier"),
	isCustomer: boolean("is_customer"),
	receivableOpen: integer("receivable_open"),
	payableOpen: integer("payable_open"),
	unassignedReceivableTaxExcluded: integer("unassigned_receivable_tax_excluded"),
	unassignedReceivableTaxIncluded: integer("unassigned_receivable_tax_included"),
	unassignedPayableTaxExcluded: integer("unassigned_payable_tax_excluded"),
	unassignedPayableTaxIncluded: integer("unassigned_payable_tax_included"),
	depositBalance: integer("deposit_balance"),
	prepaidBalance: integer("prepaid_balance"),
	purchaseCount: integer("purchase_count"),
	payableTargetTotal: integer("payable_target_total"),
	salesCount: integer("sales_count"),
	receivableTargetTotal: integer("receivable_target_total"),
}).as(sql`WITH unconfirmed_payable_revisions AS ( SELECT DISTINCT dref.revision_id FROM settlement_unit_document_refs dref JOIN purchase_documents pd ON pd.id = dref.purchase_document_id JOIN purchase_document_revisions pr_1 ON pr_1.document_id = pd.id AND pr_1.is_latest AND NOT pr_1.is_void JOIN purchase_lines pl ON pl.revision_id = pr_1.id JOIN specs s_1 ON s_1.id = pl.spec_id JOIN items i ON i.id = s_1.item_id JOIN item_categories ic ON ic.id = i.category_id WHERE pd.kind = 0 AND ic.purchase_pricing_mode = 1 AND pl.quantity = 0::numeric ), units AS ( SELECT r.partner_id, u.kind, sum(GREATEST(0, r.target_amount - r.allocated_cash_total))::integer AS open_amt, sum( CASE WHEN u.kind = 1 AND uconf.revision_id IS NOT NULL THEN 0 ELSE r.target_amount END)::integer AS target_amt FROM settlement_unit_revisions r JOIN settlement_units u ON u.id = r.unit_id LEFT JOIN unconfirmed_payable_revisions uconf ON uconf.revision_id = r.id WHERE r.is_latest AND NOT r.is_void GROUP BY r.partner_id, u.kind ), purchases AS ( SELECT r.default_partner_id AS partner_id, count(DISTINCT d.id)::integer AS purchase_count, COALESCE(sum(pl.line_amount) FILTER (WHERE d.current_settlement_unit_id IS NULL AND pl.unit_price_tax_mode = 0), 0::bigint)::integer AS unassigned_payable_ex, COALESCE(sum(pl.line_amount) FILTER (WHERE d.current_settlement_unit_id IS NULL AND pl.unit_price_tax_mode = 1), 0::bigint)::integer AS unassigned_payable_inc FROM purchase_document_revisions r JOIN purchase_documents d ON d.id = r.document_id LEFT JOIN purchase_lines pl ON pl.revision_id = r.id WHERE r.is_latest AND NOT r.is_void AND d.kind = 0 AND r.default_partner_id IS NOT NULL GROUP BY r.default_partner_id ), sales AS ( SELECT r.customer_id AS partner_id, count(DISTINCT d.id)::integer AS sales_count, COALESCE(sum(sl.line_amount) FILTER (WHERE d.current_settlement_unit_id IS NULL AND sl.unit_price_tax_mode = 0), 0::bigint)::integer AS unassigned_receivable_ex, COALESCE(sum(sl.line_amount) FILTER (WHERE d.current_settlement_unit_id IS NULL AND sl.unit_price_tax_mode = 1), 0::bigint)::integer AS unassigned_receivable_inc FROM sales_document_revisions r JOIN sales_documents d ON d.id = r.document_id LEFT JOIN sales_lines sl ON sl.revision_id = r.id WHERE r.is_latest AND NOT r.is_void GROUP BY r.customer_id ), claim AS ( SELECT settlement_allocations.entry_id, sum(settlement_allocations.amount)::integer AS amt FROM settlement_allocations WHERE NOT settlement_allocations.is_cancelled GROUP BY settlement_allocations.entry_id ), refund_src AS ( SELECT settlement_refund_allocations.source_entry_id, sum(settlement_refund_allocations.amount)::integer AS amt FROM settlement_refund_allocations WHERE NOT settlement_refund_allocations.is_cancelled GROUP BY settlement_refund_allocations.source_entry_id ), refund_dst AS ( SELECT settlement_refund_allocations.refund_entry_id, sum(settlement_refund_allocations.amount)::integer AS amt FROM settlement_refund_allocations WHERE NOT settlement_refund_allocations.is_cancelled GROUP BY settlement_refund_allocations.refund_entry_id ), cash_kind AS ( SELECT e.primary_partner_id, e.kind, sum(e.amount)::integer AS tx_total, sum(COALESCE(c.amt, 0))::integer AS claim_total, sum( CASE WHEN e.amount > 0 THEN e.amount - COALESCE(c.amt, 0) - COALESCE(rs.amt, 0) ELSE 0 END)::integer AS from_entries, sum( CASE WHEN e.amount < 0 THEN GREATEST(0, (- e.amount) - COALESCE(rd.amt, 0)) ELSE 0 END)::integer AS unlinked FROM settlement_entries e LEFT JOIN claim c ON c.entry_id = e.id LEFT JOIN refund_src rs ON rs.source_entry_id = e.id LEFT JOIN refund_dst rd ON rd.refund_entry_id = e.id WHERE NOT e.is_cancelled AND (e.kind = ANY (ARRAY[0, 1])) GROUP BY e.primary_partner_id, e.kind ), balances AS ( SELECT cash_kind.primary_partner_id, cash_kind.kind, CASE WHEN cash_kind.unlinked > 0 THEN cash_kind.tx_total - cash_kind.claim_total ELSE cash_kind.from_entries END AS balance FROM cash_kind ) SELECT p.id AS partner_id, p.name AS partner_name, p.is_supplier, p.is_customer, COALESCE(ur.open_amt, 0) AS receivable_open, COALESCE(up.open_amt, 0) AS payable_open, COALESCE(s.unassigned_receivable_ex, 0) AS unassigned_receivable_tax_excluded, COALESCE(s.unassigned_receivable_inc, 0) AS unassigned_receivable_tax_included, COALESCE(pr.unassigned_payable_ex, 0) AS unassigned_payable_tax_excluded, COALESCE(pr.unassigned_payable_inc, 0) AS unassigned_payable_tax_included, COALESCE(br.balance, 0) AS deposit_balance, COALESCE(bd.balance, 0) AS prepaid_balance, COALESCE(pr.purchase_count, 0) AS purchase_count, COALESCE(up.target_amt, 0) AS payable_target_total, COALESCE(s.sales_count, 0) AS sales_count, COALESCE(ur.target_amt, 0) AS receivable_target_total FROM partners p LEFT JOIN units ur ON ur.partner_id = p.id AND ur.kind = 0 LEFT JOIN units up ON up.partner_id = p.id AND up.kind = 1 LEFT JOIN purchases pr ON pr.partner_id = p.id LEFT JOIN sales s ON s.partner_id = p.id LEFT JOIN balances br ON br.primary_partner_id = p.id AND br.kind = 0 LEFT JOIN balances bd ON bd.primary_partner_id = p.id AND bd.kind = 1 WHERE NOT p.is_system_company AND NOT p.is_suspended`);

export const mvDocumentDailyTotals = pgMaterializedView("mv_document_daily_totals", {	bizDate: date("biz_date"),
	stream: smallint(),
	docCount: integer("doc_count"),
	amountTotal: integer("amount_total"),
}).as(sql`SELECT pr.purchase_date AS biz_date, 0::smallint AS stream, count(*)::integer AS doc_count, COALESCE(sum(pr.tax_excluded_total), 0::bigint)::integer AS amount_total FROM purchase_document_revisions pr WHERE pr.is_latest AND NOT pr.is_void GROUP BY pr.purchase_date UNION ALL SELECT sr.sales_date AS biz_date, 1::smallint AS stream, count(*)::integer AS doc_count, COALESCE(sum(sr.tax_excluded_total), 0::bigint)::integer AS amount_total FROM sales_document_revisions sr WHERE sr.is_latest AND NOT sr.is_void GROUP BY sr.sales_date`);