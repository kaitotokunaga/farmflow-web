// 責務: store の口（マスタ・伝票・清算の読み書き）。WinUI 版 IAppDataStore（FarmFlow.Domain/Abstractions/IAppDataStore.cs）
// 注: 移植する Services と移植するテストが呼ぶメンバーだけを写す（Presence・TouchFetchedAt・InvalidateDocumentCache・
//     ReloadMasterCache・AddBackupHistory・GetDashboard・QueryDocumentDailyTotals・GetNotifications などは省く）。
//     C# の Guid.NewGuid()／DateTime.Today／UtcNow の代わりに newId()・today・now を持つ。
import type { PurchaseDocument, SalesDocument } from "../entities/documents";
import type {
  InventoryAdjustment,
  SettlementAllocation,
  SettlementEntry,
  SettlementOffsetGeneration,
  SettlementRefundAllocation,
  SettlementUnit,
} from "../entities/inventory-and-settlements";
import type {
  AuxiliaryQuantityType,
  CompanyProfile,
  ConsumptionTaxRate,
  Item,
  ItemCategory,
  Partner,
  RoundingRule,
  Spec,
  TaxCategory,
  Unit,
  UnitPriceException,
} from "../entities/masters";
import type { StockThreshold } from "../entities/stock-threshold";
import type {
  InventoryAggregationMode,
  PurchaseKind,
  SettlementEntryKind,
  SettlementUnitKind,
} from "../enums/domain-enums";
import type {
  InventoryBalance,
  InventoryChangeLogEntry,
  ItemInventoryCard,
  PartnerActivitySummary,
} from "../models/read-models";
import type { DateOnly } from "@/core/primitives";

export interface AppDataStore {
  readonly today: DateOnly;
  readonly now: Date;
  newId(): string;

  readonly partners: readonly Partner[];
  readonly itemCategories: readonly ItemCategory[];
  readonly specs: readonly Spec[];
  readonly taxCategories: readonly TaxCategory[];
  readonly taxRates: readonly ConsumptionTaxRate[];
  readonly roundingRules: readonly RoundingRule[];
  readonly company: CompanyProfile;
  readonly unitPriceExceptions: readonly UnitPriceException[];
  readonly settlementUnits: readonly SettlementUnit[];
  readonly settlements: readonly SettlementEntry[];
  readonly allocations: readonly SettlementAllocation[];
  readonly refundAllocations: readonly SettlementRefundAllocation[];
  readonly offsetGenerations: readonly SettlementOffsetGeneration[];

  getInventoryBalances(): readonly InventoryBalance[];
  getItemInventoryCards(): readonly ItemInventoryCard[];
  getInventoryCards(mode: InventoryAggregationMode): readonly ItemInventoryCard[];
  getInventoryChangeLogs(itemId: string): readonly InventoryChangeLogEntry[];
  findPartner(id: string): Partner | null;
  findSpec(id: string): Spec | null;
  findItem(id: string): Item | null;
  findItemCategory(id: string): ItemCategory | null;
  findUnit(id: string): Unit | null;
  findTaxCategory(id: string): TaxCategory | null;
  findPurchase(id: string): PurchaseDocument | null;
  findSales(id: string): SalesDocument | null;
  findAdjustment(id: string): InventoryAdjustment | null;
  queryPurchases(
    fromInclusive: DateOnly | null,
    toInclusive: DateOnly | null,
    kind?: PurchaseKind | null,
  ): readonly PurchaseDocument[];
  queryPurchasesUnsettled(kind?: PurchaseKind): readonly PurchaseDocument[];
  querySales(fromInclusive: DateOnly | null, toInclusive: DateOnly | null): readonly SalesDocument[];
  querySalesUnsettled(): readonly SalesDocument[];
  querySalesUnshipped(): readonly SalesDocument[];
  querySettlementUnits(
    kind: SettlementUnitKind,
    fromInclusive: DateOnly | null,
    toInclusive: DateOnly | null,
  ): readonly SettlementUnit[];
  querySettlementUnitsOpen(kind: SettlementUnitKind): readonly SettlementUnit[];
  /** 清算重量未確定の仕入取引 ID（最新リビジョン）。 */
  queryWeightUnconfirmedPurchaseIds(): readonly string[];
  queryPurchasesForPartner(partnerId: string): readonly PurchaseDocument[];
  queryPurchasesAssignableToPartner(partnerId: string): readonly PurchaseDocument[];
  querySalesForPartner(partnerId: string): readonly SalesDocument[];
  /** 明細の仕入先が当該取引先の販売取引（取引先詳細の出庫）。 */
  querySalesForSourcePartner(partnerId: string): readonly SalesDocument[];
  querySettlementUnitsForPartner(partnerId: string): readonly SettlementUnit[];
  querySettlementsForUnit(unitId: string): readonly SettlementEntry[];
  queryPurchasesByIds(ids: Iterable<string>): readonly PurchaseDocument[];
  querySalesByIds(ids: Iterable<string>): readonly SalesDocument[];
  querySettlementUnitsByIds(ids: Iterable<string>): readonly SettlementUnit[];
  querySettlementsForPartner(partnerId: string): readonly SettlementEntry[];
  querySettlementsSince(fromInclusive: DateOnly): readonly SettlementEntry[];
  queryCashEntriesForPartner(partnerId: string, kind: SettlementEntryKind): readonly SettlementEntry[];
  queryRefundCashEntries(): readonly SettlementEntry[];
  queryAllocationsForUnit(unitId: string): readonly SettlementAllocation[];
  queryAllocationsForEntry(entryId: string): readonly SettlementAllocation[];
  queryAllocationsNeedingDateBackfill(): readonly SettlementAllocation[];
  queryRefundAllocationsForSource(sourceEntryId: string): readonly SettlementRefundAllocation[];
  queryRefundAllocationsForRefund(refundEntryId: string): readonly SettlementRefundAllocation[];
  queryOffsetGenerationsForEntry(entryId: string): readonly SettlementOffsetGeneration[];
  queryAdjustmentsSince(fromInclusive: Date): readonly InventoryAdjustment[];
  queryPartnerActivitySummaries(): readonly PartnerActivitySummary[];
  discardOperationalWorkingSet(): void;

  upsertPartner(partner: Partner): void;
  upsertItemCategory(category: ItemCategory): void;
  upsertItem(item: Item): void;
  upsertSpec(spec: Spec): void;
  upsertUnit(unit: Unit): void;
  upsertAuxiliaryQuantityType(auxiliaryQuantityType: AuxiliaryQuantityType): void;
  upsertTaxCategory(taxCategory: TaxCategory): void;
  upsertTaxRate(taxRate: ConsumptionTaxRate): void;
  removeTaxRate(id: string): void;
  upsertRoundingRule(roundingRule: RoundingRule): void;
  upsertUnitPriceException(exception: UnitPriceException): void;
  upsertPurchase(document: PurchaseDocument, bumpRevision?: boolean, cascadeSettlement?: boolean): void;
  upsertSales(document: SalesDocument, bumpRevision?: boolean, cascadeSettlement?: boolean): void;
  removePurchase(id: string): void;
  removeSales(id: string): void;
  upsertCompany(company: CompanyProfile): void;
  addAdjustment(adjustment: InventoryAdjustment): void;
  upsertAdjustment(adjustment: InventoryAdjustment): void;
  removeAdjustment(id: string): void;
  upsertSettlementUnit(unit: SettlementUnit, recalculate?: boolean): void;
  removeSettlementUnit(id: string): void;
  findSettlementUnit(id: string): SettlementUnit | null;
  nextPurchaseDocumentNumber(asOf: DateOnly): string;
  nextHarvestDocumentNumber(asOf: DateOnly): string;
  nextSalesDocumentNumber(asOf: DateOnly): string;
  nextSettlementUnitNumber(kind: SettlementUnitKind, asOf: DateOnly): string;
  upsertSettlement(entry: SettlementEntry, recalculate?: boolean): void;
  removeSettlement(id: string): void;
  findSettlement(id: string): SettlementEntry | null;
  upsertAllocation(allocation: SettlementAllocation): void;
  upsertRefundAllocation(allocation: SettlementRefundAllocation): void;
  upsertOffsetGeneration(generation: SettlementOffsetGeneration): void;
  upsertStockThreshold(threshold: StockThreshold): void;
}
