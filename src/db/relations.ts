import { relations } from "drizzle-orm/relations";
import { taxCategories, itemCategories, auxiliaryQuantityTypes, units, items, specs, partners, unitPriceExceptions, stockThresholds, settlementPrintMergeGroups, settlementUnitRevisions, settlementPrintLineSpecs, settlementEntries, settlementUnitOffsetRefs, surchargeTypes, consumptionTaxRates, settlementUnits, purchaseDocuments, purchaseDocumentRevisions, purchaseLines, purchaseLineAuxiliaries, salesDocuments, salesDocumentRevisions, salesLines, salesLineAuxiliaries, settlementUnitDocumentRefs, settlementUnitLines, settlementUnitTaxBuckets, settlementPrintMergeMembers, settlementAllocations, settlementRefundAllocations, settlementOffsetGenerations, inventoryAdjustments, inventoryAdjustmentAuxiliaries } from "./schema";

export const itemCategoriesRelations = relations(itemCategories, ({one, many}) => ({
	taxCategory: one(taxCategories, {
		fields: [itemCategories.defaultTaxCategoryId],
		references: [taxCategories.id]
	}),
	auxiliaryQuantityTypes: many(auxiliaryQuantityTypes),
	items: many(items),
	surchargeTypes: many(surchargeTypes),
}));

export const taxCategoriesRelations = relations(taxCategories, ({many}) => ({
	itemCategories: many(itemCategories),
	consumptionTaxRates: many(consumptionTaxRates),
	purchaseDocumentRevisions: many(purchaseDocumentRevisions),
	purchaseLines: many(purchaseLines),
	salesDocumentRevisions: many(salesDocumentRevisions),
	salesLines: many(salesLines),
	settlementUnitLines: many(settlementUnitLines),
	settlementUnitTaxBuckets: many(settlementUnitTaxBuckets),
}));

export const auxiliaryQuantityTypesRelations = relations(auxiliaryQuantityTypes, ({one, many}) => ({
	itemCategory: one(itemCategories, {
		fields: [auxiliaryQuantityTypes.itemCategoryId],
		references: [itemCategories.id]
	}),
	unit: one(units, {
		fields: [auxiliaryQuantityTypes.unitId],
		references: [units.id]
	}),
	purchaseLineAuxiliaries: many(purchaseLineAuxiliaries),
	salesLineAuxiliaries: many(salesLineAuxiliaries),
	inventoryAdjustmentAuxiliaries: many(inventoryAdjustmentAuxiliaries),
}));

export const unitsRelations = relations(units, ({many}) => ({
	auxiliaryQuantityTypes: many(auxiliaryQuantityTypes),
	items: many(items),
	settlementUnitLines: many(settlementUnitLines),
}));

export const specsRelations = relations(specs, ({one, many}) => ({
	item: one(items, {
		fields: [specs.itemId],
		references: [items.id]
	}),
	unitPriceExceptions: many(unitPriceExceptions),
	stockThresholds: many(stockThresholds),
	purchaseLines: many(purchaseLines),
	salesLines: many(salesLines),
	settlementUnitLines: many(settlementUnitLines),
	settlementPrintMergeMembers: many(settlementPrintMergeMembers),
	inventoryAdjustments: many(inventoryAdjustments),
}));

export const itemsRelations = relations(items, ({one, many}) => ({
	specs: many(specs),
	stockThresholds: many(stockThresholds),
	settlementPrintMergeGroups: many(settlementPrintMergeGroups),
	itemCategory: one(itemCategories, {
		fields: [items.categoryId],
		references: [itemCategories.id]
	}),
	unit: one(units, {
		fields: [items.unitId],
		references: [units.id]
	}),
}));

export const unitPriceExceptionsRelations = relations(unitPriceExceptions, ({one, many}) => ({
	partner: one(partners, {
		fields: [unitPriceExceptions.partnerId],
		references: [partners.id]
	}),
	spec: one(specs, {
		fields: [unitPriceExceptions.specId],
		references: [specs.id]
	}),
	purchaseLines: many(purchaseLines),
	salesLines: many(salesLines),
}));

export const partnersRelations = relations(partners, ({many}) => ({
	unitPriceExceptions: many(unitPriceExceptions),
	settlementPrintMergeGroups: many(settlementPrintMergeGroups),
	purchaseDocumentRevisions: many(purchaseDocumentRevisions),
	purchaseLines: many(purchaseLines),
	salesDocumentRevisions: many(salesDocumentRevisions),
	salesLines: many(salesLines),
	settlementUnitRevisions: many(settlementUnitRevisions),
	settlementPrintMergeMembers: many(settlementPrintMergeMembers),
	settlementEntries: many(settlementEntries),
	inventoryAdjustments: many(inventoryAdjustments),
}));

export const stockThresholdsRelations = relations(stockThresholds, ({one}) => ({
	item: one(items, {
		fields: [stockThresholds.itemId],
		references: [items.id]
	}),
	spec: one(specs, {
		fields: [stockThresholds.specId],
		references: [specs.id]
	}),
}));

export const settlementPrintMergeGroupsRelations = relations(settlementPrintMergeGroups, ({one, many}) => ({
	partner: one(partners, {
		fields: [settlementPrintMergeGroups.displayPartnerId],
		references: [partners.id]
	}),
	settlementUnitRevision: one(settlementUnitRevisions, {
		fields: [settlementPrintMergeGroups.revisionId],
		references: [settlementUnitRevisions.id]
	}),
	item: one(items, {
		fields: [settlementPrintMergeGroups.displayItemId],
		references: [items.id]
	}),
	settlementPrintMergeMembers: many(settlementPrintMergeMembers),
}));

export const settlementUnitRevisionsRelations = relations(settlementUnitRevisions, ({one, many}) => ({
	settlementPrintMergeGroups: many(settlementPrintMergeGroups),
	settlementPrintLineSpecs: many(settlementPrintLineSpecs),
	settlementUnitOffsetRefs: many(settlementUnitOffsetRefs),
	partner: one(partners, {
		fields: [settlementUnitRevisions.partnerId],
		references: [partners.id]
	}),
	settlementUnit: one(settlementUnits, {
		fields: [settlementUnitRevisions.unitId],
		references: [settlementUnits.id]
	}),
	settlementUnitDocumentRefs: many(settlementUnitDocumentRefs),
	settlementUnitLines: many(settlementUnitLines),
	settlementUnitTaxBuckets: many(settlementUnitTaxBuckets),
}));

export const settlementPrintLineSpecsRelations = relations(settlementPrintLineSpecs, ({one}) => ({
	settlementUnitRevision: one(settlementUnitRevisions, {
		fields: [settlementPrintLineSpecs.revisionId],
		references: [settlementUnitRevisions.id]
	}),
}));

export const settlementUnitOffsetRefsRelations = relations(settlementUnitOffsetRefs, ({one}) => ({
	settlementEntry: one(settlementEntries, {
		fields: [settlementUnitOffsetRefs.offsetEntryId],
		references: [settlementEntries.id]
	}),
	settlementUnitRevision: one(settlementUnitRevisions, {
		fields: [settlementUnitOffsetRefs.revisionId],
		references: [settlementUnitRevisions.id]
	}),
}));

export const settlementEntriesRelations = relations(settlementEntries, ({one, many}) => ({
	settlementUnitOffsetRefs: many(settlementUnitOffsetRefs),
	partner: one(partners, {
		fields: [settlementEntries.primaryPartnerId],
		references: [partners.id]
	}),
	settlementUnit_carryoverFromUnitId: one(settlementUnits, {
		fields: [settlementEntries.carryoverFromUnitId],
		references: [settlementUnits.id],
		relationName: "settlementEntries_carryoverFromUnitId_settlementUnits_id"
	}),
	settlementUnit_carryoverToUnitId: one(settlementUnits, {
		fields: [settlementEntries.carryoverToUnitId],
		references: [settlementUnits.id],
		relationName: "settlementEntries_carryoverToUnitId_settlementUnits_id"
	}),
	settlementUnit_payableUnitId: one(settlementUnits, {
		fields: [settlementEntries.payableUnitId],
		references: [settlementUnits.id],
		relationName: "settlementEntries_payableUnitId_settlementUnits_id"
	}),
	settlementUnit_receivableUnitId: one(settlementUnits, {
		fields: [settlementEntries.receivableUnitId],
		references: [settlementUnits.id],
		relationName: "settlementEntries_receivableUnitId_settlementUnits_id"
	}),
	settlementEntry: one(settlementEntries, {
		fields: [settlementEntries.replacesEntryId],
		references: [settlementEntries.id],
		relationName: "settlementEntries_replacesEntryId_settlementEntries_id"
	}),
	settlementEntries: many(settlementEntries, {
		relationName: "settlementEntries_replacesEntryId_settlementEntries_id"
	}),
	settlementAllocations: many(settlementAllocations),
	settlementRefundAllocations_refundEntryId: many(settlementRefundAllocations, {
		relationName: "settlementRefundAllocations_refundEntryId_settlementEntries_id"
	}),
	settlementRefundAllocations_sourceEntryId: many(settlementRefundAllocations, {
		relationName: "settlementRefundAllocations_sourceEntryId_settlementEntries_id"
	}),
	settlementOffsetGenerations: many(settlementOffsetGenerations),
}));

export const surchargeTypesRelations = relations(surchargeTypes, ({one, many}) => ({
	itemCategory: one(itemCategories, {
		fields: [surchargeTypes.itemCategoryId],
		references: [itemCategories.id]
	}),
	salesLines: many(salesLines),
}));

export const consumptionTaxRatesRelations = relations(consumptionTaxRates, ({one}) => ({
	taxCategory: one(taxCategories, {
		fields: [consumptionTaxRates.taxCategoryId],
		references: [taxCategories.id]
	}),
}));

export const purchaseDocumentsRelations = relations(purchaseDocuments, ({one, many}) => ({
	settlementUnit: one(settlementUnits, {
		fields: [purchaseDocuments.currentSettlementUnitId],
		references: [settlementUnits.id]
	}),
	purchaseDocumentRevisions: many(purchaseDocumentRevisions),
	settlementUnitDocumentRefs: many(settlementUnitDocumentRefs),
}));

export const settlementUnitsRelations = relations(settlementUnits, ({many}) => ({
	purchaseDocuments: many(purchaseDocuments),
	salesDocuments: many(salesDocuments),
	settlementUnitRevisions: many(settlementUnitRevisions),
	settlementEntries_carryoverFromUnitId: many(settlementEntries, {
		relationName: "settlementEntries_carryoverFromUnitId_settlementUnits_id"
	}),
	settlementEntries_carryoverToUnitId: many(settlementEntries, {
		relationName: "settlementEntries_carryoverToUnitId_settlementUnits_id"
	}),
	settlementEntries_payableUnitId: many(settlementEntries, {
		relationName: "settlementEntries_payableUnitId_settlementUnits_id"
	}),
	settlementEntries_receivableUnitId: many(settlementEntries, {
		relationName: "settlementEntries_receivableUnitId_settlementUnits_id"
	}),
	settlementAllocations_payableUnitId: many(settlementAllocations, {
		relationName: "settlementAllocations_payableUnitId_settlementUnits_id"
	}),
	settlementAllocations_receivableUnitId: many(settlementAllocations, {
		relationName: "settlementAllocations_receivableUnitId_settlementUnits_id"
	}),
}));

export const purchaseDocumentRevisionsRelations = relations(purchaseDocumentRevisions, ({one, many}) => ({
	partner: one(partners, {
		fields: [purchaseDocumentRevisions.defaultPartnerId],
		references: [partners.id]
	}),
	purchaseDocument: one(purchaseDocuments, {
		fields: [purchaseDocumentRevisions.documentId],
		references: [purchaseDocuments.id]
	}),
	taxCategory: one(taxCategories, {
		fields: [purchaseDocumentRevisions.defaultTaxCategoryId],
		references: [taxCategories.id]
	}),
	purchaseLines: many(purchaseLines),
	settlementUnitDocumentRefs: many(settlementUnitDocumentRefs),
}));

export const purchaseLinesRelations = relations(purchaseLines, ({one, many}) => ({
	partner: one(partners, {
		fields: [purchaseLines.partnerId],
		references: [partners.id]
	}),
	purchaseDocumentRevision: one(purchaseDocumentRevisions, {
		fields: [purchaseLines.revisionId],
		references: [purchaseDocumentRevisions.id]
	}),
	spec: one(specs, {
		fields: [purchaseLines.specId],
		references: [specs.id]
	}),
	taxCategory: one(taxCategories, {
		fields: [purchaseLines.taxCategoryId],
		references: [taxCategories.id]
	}),
	unitPriceException: one(unitPriceExceptions, {
		fields: [purchaseLines.appliedUnitPriceId],
		references: [unitPriceExceptions.id]
	}),
	purchaseLineAuxiliaries: many(purchaseLineAuxiliaries),
}));

export const purchaseLineAuxiliariesRelations = relations(purchaseLineAuxiliaries, ({one}) => ({
	auxiliaryQuantityType: one(auxiliaryQuantityTypes, {
		fields: [purchaseLineAuxiliaries.auxiliaryQuantityTypeId],
		references: [auxiliaryQuantityTypes.id]
	}),
	purchaseLine: one(purchaseLines, {
		fields: [purchaseLineAuxiliaries.lineId],
		references: [purchaseLines.id]
	}),
}));

export const salesDocumentsRelations = relations(salesDocuments, ({one, many}) => ({
	settlementUnit: one(settlementUnits, {
		fields: [salesDocuments.currentSettlementUnitId],
		references: [settlementUnits.id]
	}),
	salesDocumentRevisions: many(salesDocumentRevisions),
	settlementUnitDocumentRefs: many(settlementUnitDocumentRefs),
}));

export const salesDocumentRevisionsRelations = relations(salesDocumentRevisions, ({one, many}) => ({
	partner: one(partners, {
		fields: [salesDocumentRevisions.customerId],
		references: [partners.id]
	}),
	salesDocument: one(salesDocuments, {
		fields: [salesDocumentRevisions.documentId],
		references: [salesDocuments.id]
	}),
	taxCategory: one(taxCategories, {
		fields: [salesDocumentRevisions.defaultTaxCategoryId],
		references: [taxCategories.id]
	}),
	salesLines: many(salesLines),
	settlementUnitDocumentRefs: many(settlementUnitDocumentRefs),
}));

export const salesLinesRelations = relations(salesLines, ({one, many}) => ({
	surchargeType: one(surchargeTypes, {
		fields: [salesLines.appliedSurchargeTypeId],
		references: [surchargeTypes.id]
	}),
	taxCategory: one(taxCategories, {
		fields: [salesLines.taxCategoryId],
		references: [taxCategories.id]
	}),
	unitPriceException: one(unitPriceExceptions, {
		fields: [salesLines.appliedUnitPriceId],
		references: [unitPriceExceptions.id]
	}),
	partner: one(partners, {
		fields: [salesLines.sourcePartnerId],
		references: [partners.id]
	}),
	salesDocumentRevision: one(salesDocumentRevisions, {
		fields: [salesLines.revisionId],
		references: [salesDocumentRevisions.id]
	}),
	spec: one(specs, {
		fields: [salesLines.specId],
		references: [specs.id]
	}),
	salesLineAuxiliaries: many(salesLineAuxiliaries),
}));

export const salesLineAuxiliariesRelations = relations(salesLineAuxiliaries, ({one}) => ({
	auxiliaryQuantityType: one(auxiliaryQuantityTypes, {
		fields: [salesLineAuxiliaries.auxiliaryQuantityTypeId],
		references: [auxiliaryQuantityTypes.id]
	}),
	salesLine: one(salesLines, {
		fields: [salesLineAuxiliaries.lineId],
		references: [salesLines.id]
	}),
}));

export const settlementUnitDocumentRefsRelations = relations(settlementUnitDocumentRefs, ({one}) => ({
	purchaseDocumentRevision: one(purchaseDocumentRevisions, {
		fields: [settlementUnitDocumentRefs.purchaseDocumentRevisionId],
		references: [purchaseDocumentRevisions.id]
	}),
	purchaseDocument: one(purchaseDocuments, {
		fields: [settlementUnitDocumentRefs.purchaseDocumentId],
		references: [purchaseDocuments.id]
	}),
	salesDocumentRevision: one(salesDocumentRevisions, {
		fields: [settlementUnitDocumentRefs.salesDocumentRevisionId],
		references: [salesDocumentRevisions.id]
	}),
	salesDocument: one(salesDocuments, {
		fields: [settlementUnitDocumentRefs.salesDocumentId],
		references: [salesDocuments.id]
	}),
	settlementUnitRevision: one(settlementUnitRevisions, {
		fields: [settlementUnitDocumentRefs.revisionId],
		references: [settlementUnitRevisions.id]
	}),
}));

export const settlementUnitLinesRelations = relations(settlementUnitLines, ({one}) => ({
	settlementUnitRevision: one(settlementUnitRevisions, {
		fields: [settlementUnitLines.revisionId],
		references: [settlementUnitRevisions.id]
	}),
	taxCategory: one(taxCategories, {
		fields: [settlementUnitLines.taxCategoryId],
		references: [taxCategories.id]
	}),
	unit: one(units, {
		fields: [settlementUnitLines.measureUnitId],
		references: [units.id]
	}),
	spec: one(specs, {
		fields: [settlementUnitLines.specId],
		references: [specs.id]
	}),
}));

export const settlementUnitTaxBucketsRelations = relations(settlementUnitTaxBuckets, ({one}) => ({
	settlementUnitRevision: one(settlementUnitRevisions, {
		fields: [settlementUnitTaxBuckets.revisionId],
		references: [settlementUnitRevisions.id]
	}),
	taxCategory: one(taxCategories, {
		fields: [settlementUnitTaxBuckets.taxCategoryId],
		references: [taxCategories.id]
	}),
}));

export const settlementPrintMergeMembersRelations = relations(settlementPrintMergeMembers, ({one}) => ({
	partner: one(partners, {
		fields: [settlementPrintMergeMembers.sourcePartnerId],
		references: [partners.id]
	}),
	settlementPrintMergeGroup: one(settlementPrintMergeGroups, {
		fields: [settlementPrintMergeMembers.groupId],
		references: [settlementPrintMergeGroups.id]
	}),
	spec: one(specs, {
		fields: [settlementPrintMergeMembers.specId],
		references: [specs.id]
	}),
}));

export const settlementAllocationsRelations = relations(settlementAllocations, ({one}) => ({
	settlementEntry: one(settlementEntries, {
		fields: [settlementAllocations.entryId],
		references: [settlementEntries.id]
	}),
	settlementUnit_payableUnitId: one(settlementUnits, {
		fields: [settlementAllocations.payableUnitId],
		references: [settlementUnits.id],
		relationName: "settlementAllocations_payableUnitId_settlementUnits_id"
	}),
	settlementUnit_receivableUnitId: one(settlementUnits, {
		fields: [settlementAllocations.receivableUnitId],
		references: [settlementUnits.id],
		relationName: "settlementAllocations_receivableUnitId_settlementUnits_id"
	}),
}));

export const settlementRefundAllocationsRelations = relations(settlementRefundAllocations, ({one}) => ({
	settlementEntry_refundEntryId: one(settlementEntries, {
		fields: [settlementRefundAllocations.refundEntryId],
		references: [settlementEntries.id],
		relationName: "settlementRefundAllocations_refundEntryId_settlementEntries_id"
	}),
	settlementEntry_sourceEntryId: one(settlementEntries, {
		fields: [settlementRefundAllocations.sourceEntryId],
		references: [settlementEntries.id],
		relationName: "settlementRefundAllocations_sourceEntryId_settlementEntries_id"
	}),
}));

export const settlementOffsetGenerationsRelations = relations(settlementOffsetGenerations, ({one}) => ({
	settlementEntry: one(settlementEntries, {
		fields: [settlementOffsetGenerations.entryId],
		references: [settlementEntries.id]
	}),
}));

export const inventoryAdjustmentsRelations = relations(inventoryAdjustments, ({one, many}) => ({
	partner: one(partners, {
		fields: [inventoryAdjustments.partnerId],
		references: [partners.id]
	}),
	spec: one(specs, {
		fields: [inventoryAdjustments.specId],
		references: [specs.id]
	}),
	inventoryAdjustmentAuxiliaries: many(inventoryAdjustmentAuxiliaries),
}));

export const inventoryAdjustmentAuxiliariesRelations = relations(inventoryAdjustmentAuxiliaries, ({one}) => ({
	auxiliaryQuantityType: one(auxiliaryQuantityTypes, {
		fields: [inventoryAdjustmentAuxiliaries.auxiliaryQuantityTypeId],
		references: [auxiliaryQuantityTypes.id]
	}),
	inventoryAdjustment: one(inventoryAdjustments, {
		fields: [inventoryAdjustmentAuxiliaries.inventoryAdjustmentId],
		references: [inventoryAdjustments.id]
	}),
}));