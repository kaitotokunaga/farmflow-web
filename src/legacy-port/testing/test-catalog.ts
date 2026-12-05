// 責務: テスト用の固定 ID・最小マスタを積んだ store（create／seed）・伝票ファクトリ。WinUI 版 TestCatalog（FarmFlow.Domain.Tests/TestCatalog.cs）
// 注: C# の Guid.NewGuid() は domain で使えないため、ファクトリは newId を引数で受ける。
import { Decimal } from "@/core/decimal";
import {
  PurchaseKind,
  PurchasePricingMode,
  RoundingMethod,
  RoundingTarget,
  UnitPriceTaxMode,
} from "../enums/domain-enums";
import {
  createPurchaseDocument,
  createPurchaseLine,
  createSalesDocument,
  createSalesLine,
} from "../entities/documents";
import type { PurchaseDocument, PurchaseLine, SalesDocument } from "../entities/documents";
import {
  createConsumptionTaxRate,
  createItem,
  createItemCategory,
  createPartner,
  createRoundingRule,
  createSpec,
  createTaxCategory,
  createUnit,
} from "../entities/masters";
import { InMemoryAppDataStore } from "../store/in-memory-app-data-store";
import type { StoreOptions, StoreTable } from "../store/in-memory-app-data-store";
import { SystemPartners } from "../system-partners";
import type { DateOnly, NewId } from "@/core/primitives";
import { WellKnownTaxCategories } from "../well-known-tax-categories";

const ALL_TABLES: readonly StoreTable[] = [
  "partners",
  "itemCategories",
  "items",
  "specs",
  "units",
  "surchargeTypes",
  "auxiliaryQuantityTypes",
  "taxCategories",
  "taxRates",
  "roundingRules",
  "unitPriceExceptions",
  "company",
  "purchases",
  "sales",
  "adjustments",
  "settlementUnits",
  "settlements",
  "allocations",
  "refundAllocations",
  "offsetGenerations",
  "stockThresholds",
];

/** 12 桁の連番の ID（既定の prefix は TestCatalog の固定 ID と重ならない） */
export function sequentialIds(prefix = "00000000-0000-4000-8000-"): NewId {
  let n = 0;
  return () => prefix + String(++n).padStart(12, "0");
}

export const TestCatalog = {
  UnitId: "aaaaaaaa-0001-0001-0001-000000000001",
  SupplierId: "aaaaaaaa-0002-0002-0002-000000000001",
  CustomerId: "aaaaaaaa-0002-0002-0002-000000000002",
  WeightCategoryId: "aaaaaaaa-0003-0003-0003-000000000001",
  NoStockCategoryId: "aaaaaaaa-0003-0003-0003-000000000002",
  PotatoItemId: "aaaaaaaa-0004-0004-0004-000000000001",
  WeightItemId: "aaaaaaaa-0004-0004-0004-000000000002",
  NoStockItemId: "aaaaaaaa-0004-0004-0004-000000000003",
  PotatoSpecId: "aaaaaaaa-0005-0005-0005-000000000001",
  WeightSpecId: "aaaaaaaa-0005-0005-0005-000000000002",
  NoStockSpecId: "aaaaaaaa-0005-0005-0005-000000000003",

  /** 全表を空の all で読み込み、seed のマスタを積む（seed の書き込みは変更に数えない）。
   *  today の既定は DateTime.Today に頼らない C# テストが通る値。頼るテストは today を渡す */
  create(options: Partial<StoreOptions> = {}): InMemoryAppDataStore {
    const store = new InMemoryAppDataStore({
      today: "2026-08-01",
      now: new Date("2026-08-01T00:00:00Z"),
      newId: sequentialIds(),
      ...options,
    });
    for (const table of ALL_TABLES) store.load(table, [], { kind: "all" });
    TestCatalog.seed(store);
    store.clearChanges();
    return store;
  },

  seed(store: InMemoryAppDataStore): void {
    const c = TestCatalog;
    store.upsertTaxCategory(
      createTaxCategory({ id: WellKnownTaxCategories.NonTaxable, name: "非課税", isZeroRate: true, sortOrder: 1 }),
    );
    store.upsertTaxCategory(
      createTaxCategory({ id: WellKnownTaxCategories.Reduced, name: "軽減税率", isZeroRate: false, sortOrder: 2 }),
    );
    store.upsertTaxCategory(
      createTaxCategory({ id: WellKnownTaxCategories.Standard, name: "標準税率", isZeroRate: false, sortOrder: 3 }),
    );
    store.upsertTaxRate(
      createConsumptionTaxRate({
        id: "aaaaaaaa-0006-0006-0006-000000000001",
        taxCategoryId: WellKnownTaxCategories.Reduced,
        ratePercent: Decimal.fromInt(8),
        effectiveFrom: "2019-10-01",
      }),
    );
    store.upsertTaxRate(
      createConsumptionTaxRate({
        id: "aaaaaaaa-0006-0006-0006-000000000002",
        taxCategoryId: WellKnownTaxCategories.Standard,
        ratePercent: Decimal.fromInt(10),
        effectiveFrom: "2019-10-01",
      }),
    );
    store.upsertRoundingRule(
      createRoundingRule({
        id: "aaaaaaaa-0007-0007-0007-000000000001",
        target: RoundingTarget.Payable,
        method: RoundingMethod.Floor,
        effectiveFrom: "2000-01-01",
      }),
    );
    store.upsertRoundingRule(
      createRoundingRule({
        id: "aaaaaaaa-0007-0007-0007-000000000002",
        target: RoundingTarget.Receivable,
        method: RoundingMethod.Floor,
        effectiveFrom: "2000-01-01",
      }),
    );
    store.upsertUnit(createUnit({ id: c.UnitId, name: "kg", sortOrder: 1 }));
    // C# の Partner.CreatedAt の既定は UtcNow → store.now
    store.upsertPartner(createPartner({ id: c.SupplierId, name: "仕入先A", isSupplier: true, createdAt: store.now }));
    store.upsertPartner(createPartner({ id: c.CustomerId, name: "得意先B", isCustomer: true, createdAt: store.now }));
    store.upsertPartner(
      createPartner({
        id: SystemPartners.CompanyPartnerId,
        name: "自社",
        isSystemCompany: true,
        isSupplier: true,
        createdAt: store.now,
      }),
    );

    store.upsertItemCategory(
      createItemCategory({
        id: InMemoryAppDataStore.SweetPotatoCategoryId,
        name: "さつまいも",
        tracksInventory: true,
        splitInventoryBySupplier: true,
        allowsOwnHarvest: true,
        usesSpecs: true,
        defaultTaxCategoryId: WellKnownTaxCategories.Reduced,
        purchasePricingMode: PurchasePricingMode.Standard,
      }),
    );
    store.upsertItemCategory(
      createItemCategory({
        id: c.WeightCategoryId,
        name: "重量清算",
        tracksInventory: true,
        splitInventoryBySupplier: true,
        allowsOwnHarvest: true,
        usesSpecs: true,
        defaultTaxCategoryId: WellKnownTaxCategories.Reduced,
        purchasePricingMode: PurchasePricingMode.WeightSettlement,
      }),
    );
    store.upsertItemCategory(
      createItemCategory({
        id: c.NoStockCategoryId,
        name: "在庫なし",
        tracksInventory: false,
        usesSpecs: true,
        defaultTaxCategoryId: WellKnownTaxCategories.Standard,
        purchasePricingMode: PurchasePricingMode.Standard,
      }),
    );

    store.upsertSpec(
      createSpec({
        id: c.PotatoSpecId,
        itemId: c.PotatoItemId,
        name: "2L",
        purchaseUnitPrice: 100,
        salesUnitPrice: 150,
      }),
    );
    store.upsertSpec(
      createSpec({
        id: c.WeightSpecId,
        itemId: c.WeightItemId,
        name: "標準",
        purchaseUnitPrice: 80,
        salesUnitPrice: 120,
      }),
    );
    store.upsertSpec(
      createSpec({
        id: c.NoStockSpecId,
        itemId: c.NoStockItemId,
        name: "標準",
        purchaseUnitPrice: 50,
        salesUnitPrice: 50,
      }),
    );

    store.upsertItem(
      createItem({
        id: c.PotatoItemId,
        name: "紅はるか",
        categoryId: InMemoryAppDataStore.SweetPotatoCategoryId,
        unitId: c.UnitId,
      }),
    );
    store.upsertItem(
      createItem({ id: c.WeightItemId, name: "重量いも", categoryId: c.WeightCategoryId, unitId: c.UnitId }),
    );
    store.upsertItem(
      createItem({ id: c.NoStockItemId, name: "手数料", categoryId: c.NoStockCategoryId, unitId: c.UnitId }),
    );
  },
} as const;

export function standardLine(
  newId: NewId,
  specId: string,
  partnerId: string,
  quantity: Decimal,
  unitPrice: number,
  lineAmount: number,
): PurchaseLine {
  return createPurchaseLine({
    id: newId(),
    specId,
    partnerId,
    quantity,
    grossQuantity: quantity,
    inboundQuantity: quantity,
    unitPrice: Decimal.fromInt(unitPrice),
    lineAmount,
    lineTotal: lineAmount,
    taxCategoryId: WellKnownTaxCategories.NonTaxable,
  });
}

export function purchase(
  newId: NewId,
  date: DateOnly,
  partnerId: string,
  number: string,
  ...lines: PurchaseLine[]
): PurchaseDocument {
  const id = newId();
  for (const line of lines) line.documentId = id;
  const sum = (mode: UnitPriceTaxMode) =>
    lines.filter((l) => l.unitPriceTaxMode === mode).reduce((s, l) => s + l.lineAmount, 0);
  return createPurchaseDocument({
    id,
    documentNumber: number,
    kind: PurchaseKind.Purchase,
    purchaseDate: date,
    defaultPartnerId: partnerId,
    defaultTaxCategoryId: WellKnownTaxCategories.NonTaxable,
    taxExcludedTotal: sum(UnitPriceTaxMode.Exclusive),
    taxIncludedTotal: sum(UnitPriceTaxMode.Inclusive),
    lines: [...lines],
  });
}

export function sale(
  newId: NewId,
  date: DateOnly,
  customerId: string,
  number: string,
  specId: string,
  quantity: Decimal,
  unitPrice: number,
  lineAmount: number,
): SalesDocument {
  const id = newId();
  return createSalesDocument({
    id,
    documentNumber: number,
    salesDate: date,
    customerId,
    defaultTaxCategoryId: WellKnownTaxCategories.NonTaxable,
    taxExcludedTotal: lineAmount,
    taxIncludedTotal: 0,
    lines: [
      createSalesLine({
        id: newId(),
        documentId: id,
        specId,
        quantity,
        unitPrice: Decimal.fromInt(unitPrice),
        lineAmount,
        lineTotal: lineAmount,
        taxCategoryId: WellKnownTaxCategories.NonTaxable,
        sourcePartnerId: TestCatalog.SupplierId,
      }),
    ],
  });
}
