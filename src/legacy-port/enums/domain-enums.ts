// 責務: ドメインの全列挙（値は C# と同じ数）。WinUI 版 FarmFlow.Domain.Enums（FarmFlow.Domain/Enums/DomainEnums.cs）

export const RoundingTarget = {
  Payable: 0,
  Receivable: 1,
} as const;
export type RoundingTarget = (typeof RoundingTarget)[keyof typeof RoundingTarget];

export const RoundingMethod = {
  Floor: 0,
  Ceiling: 1,
  RoundHalfUp: 2,
} as const;
export type RoundingMethod = (typeof RoundingMethod)[keyof typeof RoundingMethod];

export const SurchargeTaxMode = {
  IncludeInTax: 0,
  AddAfterTax: 1,
} as const;
export type SurchargeTaxMode = (typeof SurchargeTaxMode)[keyof typeof SurchargeTaxMode];

export const UnitPriceTaxMode = {
  Exclusive: 0,
  Inclusive: 1,
} as const;
export type UnitPriceTaxMode = (typeof UnitPriceTaxMode)[keyof typeof UnitPriceTaxMode];

export const DeliveryStatus = {
  Undelivered: 0,
  Delivered: 1,
  NeedsRedelivery: 2,
} as const;
export type DeliveryStatus = (typeof DeliveryStatus)[keyof typeof DeliveryStatus];

export const CashProgressStatus = {
  Unpaid: 0,
  Partial: 1,
  Paid: 2,
} as const;
export type CashProgressStatus = (typeof CashProgressStatus)[keyof typeof CashProgressStatus];

export const CashDisplayStatus = {
  Unpaid: 0,
  Paid: 1,
  NeedsSettlement: 2,
  CarriedOver: 3,
  PartiallyCarriedOver: 4,
  Partial: 5,
} as const;
export type CashDisplayStatus = (typeof CashDisplayStatus)[keyof typeof CashDisplayStatus];

export const ReconciliationStatus = {
  Normal: 0,
  NeedsSettlement: 1,
} as const;
export type ReconciliationStatus = (typeof ReconciliationStatus)[keyof typeof ReconciliationStatus];

export const InclusionStatus = {
  NotIncluded: 0,
  Included: 1,
} as const;
export type InclusionStatus = (typeof InclusionStatus)[keyof typeof InclusionStatus];

export const CashStatus = {
  Open: 0,
  Settled: 1,
} as const;
export type CashStatus = (typeof CashStatus)[keyof typeof CashStatus];

export const AdjustmentReason = {
  Stocktake: 0,
  Discard: 1,
  WeightChange: 2,
  Other: 3,
} as const;
export type AdjustmentReason = (typeof AdjustmentReason)[keyof typeof AdjustmentReason];

export const InventoryChangeKind = {
  Purchase: 0,
  Sales: 1,
  Stocktake: 2,
} as const;
export type InventoryChangeKind = (typeof InventoryChangeKind)[keyof typeof InventoryChangeKind];

export const SettlementEntryKind = {
  Receipt: 0,
  Disbursement: 1,
  Offset: 2,
  Carryover: 3,
} as const;
export type SettlementEntryKind = (typeof SettlementEntryKind)[keyof typeof SettlementEntryKind];

export const PartnerBalanceKind = {
  UnallocatedReceipt: 0,
  UnallocatedDisbursement: 1,
} as const;
export type PartnerBalanceKind = (typeof PartnerBalanceKind)[keyof typeof PartnerBalanceKind];

export const SettlementUnitKind = {
  Receivable: 0,
  Payable: 1,
} as const;
export type SettlementUnitKind = (typeof SettlementUnitKind)[keyof typeof SettlementUnitKind];

export const SettlementUnitLineSign = {
  Add: 0,
  Subtract: 1,
} as const;
export type SettlementUnitLineSign = (typeof SettlementUnitLineSign)[keyof typeof SettlementUnitLineSign];

export const EditLogAction = {
  Create: 0,
  Update: 1,
  Cancel: 2,
} as const;
export type EditLogAction = (typeof EditLogAction)[keyof typeof EditLogAction];

export const NotificationKind = {
  NegativeInventory: 0,
  UnsettledUnit: 2,
  LowStock: 3,
  Overstock: 4,
  UnassignedDocument: 6,
  PartnerBalance: 7,
  NeedsRedelivery: 8,
  Undelivered: 9,
  UnshippedSales: 10,
  WeightUnconfirmedPurchase: 11,
  UnpaidSettlement: 12,
  PartialSettlement: 13,
  NeedsSettlement: 14,
  UnsettledDocument: 2,
} as const;
export type NotificationKind = (typeof NotificationKind)[keyof typeof NotificationKind];

export const PartnerActivityLogKind = {
  Purchase: 0,
  Sales: 1,
  Receivable: 2,
  Payable: 3,
  Receipt: 4,
  Disbursement: 5,
  Offset: 6,
  Carryover: 7,
  PartnerBalance: 8,
  Issue: 9,
} as const;
export type PartnerActivityLogKind = (typeof PartnerActivityLogKind)[keyof typeof PartnerActivityLogKind];

export const BackupHistoryStatus = {
  Succeeded: 0,
  Failed: 1,
} as const;
export type BackupHistoryStatus = (typeof BackupHistoryStatus)[keyof typeof BackupHistoryStatus];

export const StockLevelStatus = {
  Normal: 0,
  Low: 1,
  Overstock: 2,
  Negative: 3,
} as const;
export type StockLevelStatus = (typeof StockLevelStatus)[keyof typeof StockLevelStatus];

export const ShippingStatus = {
  Pending: 0,
  Shipped: 1,
} as const;
export type ShippingStatus = (typeof ShippingStatus)[keyof typeof ShippingStatus];

export const InventoryAggregationMode = {
  ByItem: 0,
  ByItemSpec: 1,
} as const;
export type InventoryAggregationMode = (typeof InventoryAggregationMode)[keyof typeof InventoryAggregationMode];

export const DataFetchStatus = {
  Online: 0,
  Offline: 1,
  Error: 2,
  Mock: 3,
} as const;
export type DataFetchStatus = (typeof DataFetchStatus)[keyof typeof DataFetchStatus];

export const PurchaseKind = {
  Purchase: 0,
  Harvest: 1,
} as const;
export type PurchaseKind = (typeof PurchaseKind)[keyof typeof PurchaseKind];

export const SealKind = {
  Round: 0,
  Square: 1,
} as const;
export type SealKind = (typeof SealKind)[keyof typeof SealKind];

export const SettlementSealChoice = {
  Round: 0,
  Square: 1,
  None: 2,
} as const;
export type SettlementSealChoice = (typeof SettlementSealChoice)[keyof typeof SettlementSealChoice];

export const PurchasePricingMode = {
  Standard: 0,
  WeightSettlement: 1,
} as const;
export type PurchasePricingMode = (typeof PurchasePricingMode)[keyof typeof PurchasePricingMode];

export const PurchaseWeightStatus = {
  Confirmed: 0,
  NotApplicable: 1,
  Unconfirmed: 2,
} as const;
export type PurchaseWeightStatus = (typeof PurchaseWeightStatus)[keyof typeof PurchaseWeightStatus];

export const DashboardPeriod = {
  Day: 0,
  Week: 1,
  Month: 2,
} as const;
export type DashboardPeriod = (typeof DashboardPeriod)[keyof typeof DashboardPeriod];
