// 責務: ホーム通知センターのグループ化と直近の操作を固定する。WinUI 版 CashDisplayAndNotificationTests（FarmFlow.Domain.Tests/CashDisplayAndNotificationTests.cs）のうち store を使う 7 件の移植
//     （Cash_display_prefers_needs_settlement_then_carryover の 8 行は settlement-balance-service.test.ts）。
//     C# の store は在庫をメモリ上の伝票から数える。Web 版は在庫を受け取るので、在庫なしの aggregates を渡す。
import { describe, expect, it } from "vitest";
import { Decimal } from "@/core/decimal";
import { createPurchaseLine } from "../entities/documents";
import {
  createInventoryAdjustment,
  createSettlementEntry,
  createSettlementUnit,
} from "../entities/inventory-and-settlements";
import type { SettlementUnit } from "../entities/inventory-and-settlements";
import {
  AdjustmentReason,
  CashProgressStatus,
  ReconciliationStatus,
  SettlementEntryKind,
  SettlementUnitKind,
  UnitPriceTaxMode,
} from "../enums/domain-enums";
import { createItemInventoryCard } from "../models/read-models";
import { StockLevelStatus } from "../enums/domain-enums";
import { purchase, sale, standardLine, TestCatalog } from "../testing/test-catalog";
import { WellKnownTaxCategories } from "../well-known-tax-categories";
import * as DocumentTotalsDisplay from "./document-totals-display";
import * as NotificationCenterService from "./notification-center-service";

const D = (n: number) => Decimal.fromInt(n);
const C = TestCatalog;
const createStore = () => C.create({ aggregates: { inventoryBalances: () => [] } });

const openUnit = (id: string, kind: SettlementUnitKind, partnerId: string): SettlementUnit =>
  createSettlementUnit({
    id,
    kind,
    partnerId,
    issueDate: "2026-08-01",
    name: "test",
    targetAmount: 10000,
    allocatedCashTotal: 3000,
  });

describe("CashDisplayAndNotificationTests", () => {
  it("Notification_groups_partial_is_not_unpaid", () => {
    const store = createStore();
    const unit = openUnit(store.newId(), SettlementUnitKind.Receivable, C.CustomerId);
    unit.cashProgress = CashProgressStatus.Partial;
    unit.reconciliationStatus = ReconciliationStatus.Normal;
    store.upsertSettlementUnit(unit, false);

    const groups = NotificationCenterService.buildGroups(store);
    expect(groups.some((g) => g.label === "未決済の請求")).toBe(false);
    expect(groups.some((g) => g.label.includes("一部入金"))).toBe(false);
    expect(groups.some((g) => g.label === "要精算の請求")).toBe(false);
  });

  it("Notification_groups_needs_settlement_separately", () => {
    const store = createStore();
    const unit = openUnit(store.newId(), SettlementUnitKind.Receivable, C.CustomerId);
    unit.cashProgress = CashProgressStatus.Partial;
    unit.reconciliationStatus = ReconciliationStatus.NeedsSettlement;
    store.upsertSettlementUnit(unit, false);

    const groups = NotificationCenterService.buildGroups(store);
    expect(groups.some((g) => g.label === "要精算の請求")).toBe(true);
    expect(groups.some((g) => g.label === "未決済の請求")).toBe(false);
    expect(groups.some((g) => g.label.includes("一部入金"))).toBe(false);
  });

  it("Notification_groups_partial_payable_is_not_unpaid", () => {
    const store = createStore();
    const unit = openUnit(store.newId(), SettlementUnitKind.Payable, C.SupplierId);
    unit.cashProgress = CashProgressStatus.Partial;
    unit.reconciliationStatus = ReconciliationStatus.Normal;
    store.upsertSettlementUnit(unit, false);

    const groups = NotificationCenterService.buildGroups(store);
    expect(groups.some((g) => g.label === "未決済の支払")).toBe(false);
    expect(groups.some((g) => g.label.includes("一部出金"))).toBe(false);
  });

  it("Notification_excludes_amount_unconfirmed_payable_from_unpaid_group", () => {
    const store = createStore();
    const p = purchase(
      store.newId,
      "2026-08-01",
      C.SupplierId,
      "P-202608-001",
      createPurchaseLine({
        id: store.newId(),
        specId: C.WeightSpecId,
        partnerId: C.SupplierId,
        grossQuantity: Decimal.parse("40"),
        inboundQuantity: Decimal.parse("40"),
        quantity: Decimal.parse("0"),
        unitPrice: D(80),
        lineAmount: 0,
        taxCategoryId: WellKnownTaxCategories.NonTaxable,
      }),
    );
    store.upsertPurchase(p);
    const unit = openUnit(store.newId(), SettlementUnitKind.Payable, C.SupplierId);
    unit.documentIds = [p.id];
    unit.cashProgress = CashProgressStatus.Unpaid;
    unit.targetAmount = 0;
    unit.allocatedCashTotal = 0;
    store.upsertSettlementUnit(unit, false);

    const groups = NotificationCenterService.buildGroups(store);
    expect(groups.some((g) => g.label === "清算重量未確定の仕入")).toBe(true);
    expect(groups.some((g) => g.label === "未決済の支払")).toBe(false);
    expect(groups.some((g) => g.label === "未算入（支払）")).toBe(false);
  });

  it("Notification_unincluded_purchase_includes_inclusive_only", () => {
    const store = createStore();
    const p = purchase(
      store.newId,
      "2026-08-01",
      C.SupplierId,
      "P-202608-010",
      standardLine(store.newId, C.PotatoSpecId, C.SupplierId, D(1), 800, 800),
    );
    p.lines[0].unitPriceTaxMode = UnitPriceTaxMode.Inclusive;
    p.taxExcludedTotal = 0;
    p.taxIncludedTotal = 800;
    store.upsertPurchase(p);

    const groups = NotificationCenterService.buildGroups(store).filter((g) => g.label === "未算入（支払）");
    expect(groups).toHaveLength(1);
    expect(groups[0].items).toHaveLength(1);
    const item = groups[0].items[0];
    expect(item.title).toBe("P-202608-010");
    expect(item.subtitle).toContain(DocumentTotalsDisplay.format(0, 800));
  });

  it("Notification_unincluded_purchase_includes_negative_exclusive", () => {
    const store = createStore();
    const p = purchase(
      store.newId,
      "2026-08-01",
      C.SupplierId,
      "P-202608-011",
      standardLine(store.newId, C.PotatoSpecId, C.SupplierId, Decimal.parse("-1"), 500, -500),
    );
    p.taxExcludedTotal = -500;
    p.taxIncludedTotal = 0;
    store.upsertPurchase(p);

    const groups = NotificationCenterService.buildGroups(store).filter((g) => g.label === "未算入（支払）");
    expect(groups).toHaveLength(1);
    expect(groups[0].items).toHaveLength(1);
    expect(groups[0].items[0].subtitle).toContain(DocumentTotalsDisplay.format(-500, 0));
  });

  it("Notification_unincluded_sale_uses_inclusive_display", () => {
    const store = createStore();
    const sl = sale(store.newId, "2026-08-01", C.CustomerId, "S-202608-010", C.PotatoSpecId, D(1), 1_200, 1_200);
    sl.lines[0].unitPriceTaxMode = UnitPriceTaxMode.Inclusive;
    sl.taxExcludedTotal = 0;
    sl.taxIncludedTotal = 1_200;
    store.upsertSales(sl);

    const groups = NotificationCenterService.buildGroups(store).filter((g) => g.label === "未算入（請求）");
    expect(groups).toHaveLength(1);
    expect(groups[0].items).toHaveLength(1);
    expect(groups[0].items[0].subtitle).toContain(DocumentTotalsDisplay.format(0, 1_200));
  });
});

describe("Web 版のみ（NotificationCenterService）", () => {
  it("在庫カードの状態から在庫の通知を作り、数量は N0 で書く", () => {
    const store = createStore();
    const card = (status: StockLevelStatus, quantity: string) =>
      createItemInventoryCard({
        itemId: C.PotatoItemId,
        specId: C.PotatoSpecId,
        itemName: "紅はるか",
        unitName: "kg",
        quantity: Decimal.parse(quantity),
        lowQuantity: Decimal.parse("1234.5"),
        maxQuantity: Decimal.parse("9999"),
        status,
      });
    const groups = NotificationCenterService.buildGroups(
      store,
      [],
      [
        card(StockLevelStatus.Negative, "-0.4"),
        card(StockLevelStatus.Low, "10.5"),
        card(StockLevelStatus.Overstock, "12000"),
      ],
    );
    expect(groups.map((g) => g.label)).toEqual(["在庫不足", "在庫小", "在庫過多"]);
    expect(groups[0].items[0].subtitle).toBe("0kg");
    expect(groups[1].items[0].subtitle).toBe("11 / 下限 1,235");
    expect(groups[2].items[0].subtitle).toBe("12,000 / 上限 9,999");
  });

  it("未充当入金・出金は取引先ごとに通知にする", () => {
    const store = createStore();
    const groups = NotificationCenterService.buildGroups(store, [
      { ...PARTNER, partnerName: "得意先B", depositBalance: 1234567 },
      { ...PARTNER, partnerName: "仕入先A", prepaidBalance: 500 },
    ]);
    expect(groups.map((g) => g.label)).toEqual(["未充当入金", "未充当出金"]);
    expect(groups[0].items[0].message).toBe("得意先B に未充当入金 1,234,567 円があります");
    expect(groups[1].items[0].subtitle).toBe("500 円");
  });

  it("buildRecentOperations は入金・調整を日数で絞り、新しい順にまとめる", () => {
    const store = C.create({ today: "2026-08-20" });
    const entry = (id: string, date: string, amount: number, createdAt: string) =>
      store.upsertSettlement(
        createSettlementEntry({
          id,
          kind: SettlementEntryKind.Receipt,
          entryDate: date,
          primaryPartnerId: C.CustomerId,
          amount,
          createdAt: new Date(createdAt),
        }),
      );
    entry(store.newId(), "2026-08-10", 1000, "2026-08-10T01:00:00Z");
    entry(store.newId(), "2026-08-19", 3000, "2026-08-19T01:00:00Z");
    entry(store.newId(), "2026-08-01", 9999, "2026-08-01T01:00:00Z");
    store.addAdjustment(
      createInventoryAdjustment({
        id: store.newId(),
        specId: C.PotatoSpecId,
        quantityBefore: D(10),
        quantityAfter: Decimal.parse("7.45"),
        quantityDelta: Decimal.parse("-2.55"),
        reason: AdjustmentReason.Discard,
        occurredAt: new Date("2026-08-19T00:00:00Z"),
      }),
    );

    const groups = NotificationCenterService.buildRecentOperations(store, 10);
    expect(groups.map((g) => g.label)).toEqual(["入金", "在庫調整"]);
    expect(groups[0].items.map((r) => r.summary)).toEqual(["得意先B 3,000 円", "得意先B 1,000 円"]);
    expect(groups[1].items[0].summary).toBe("破棄: 紅はるか -2.6kg");
  });
});

describe("Web 版のみ（JST の日付と符号付き数量）", () => {
  it("formatQuantityDelta_matches_dotnet", () => {
    const f = (v: string) => NotificationCenterService.formatQuantityDelta(Decimal.parse(v));
    expect(f("0.04")).toBe("0");
    expect(f("-0.04")).toBe("0");
    expect(f("0.049")).toBe("0");
    expect(f("0.05")).toBe("+0.1");
    expect(f("-0.05")).toBe("-0.1");
    expect(f("12.34")).toBe("+12.3");
    expect(f("0")).toBe("0");
  });

  it("buildRecentOperations は境界日の JST 0 時から数え、createdAt 既定の入金は JST 0 時扱いで並ぶ", () => {
    const store = C.create({ today: "2026-08-20" });
    store.addAdjustment(
      createInventoryAdjustment({
        id: store.newId(),
        specId: C.PotatoSpecId,
        quantityDelta: D(1),
        reason: AdjustmentReason.Other,
        occurredAt: new Date("2026-08-10T03:00:00+09:00"),
      }),
    );
    const groups = NotificationCenterService.buildRecentOperations(store, 10);
    expect(groups.map((g) => g.label)).toEqual(["在庫調整"]);
    expect(groups[0].items[0].summary).toBe("その他: 紅はるか +1kg");
  });

  it("createdAt が既定の入金は entryDate の JST 0 時、JST 3 時の行が上に並ぶ", () => {
    const store = C.create({ today: "2026-08-20" });
    const row = (id: string, createdAt: Date, amount: number) =>
      createSettlementEntry({
        id,
        kind: SettlementEntryKind.Receipt,
        entryDate: "2026-08-19",
        primaryPartnerId: C.CustomerId,
        amount,
        createdAt,
      });
    // store は upsert で createdAt の既定を now に置き換えるので、読み込みで直接入れる
    store.load(
      "settlements",
      [
        row(store.newId(), new Date("2026-08-19T03:00:00+09:00"), 3000),
        row(store.newId(), new Date("0001-01-01T00:00:00Z"), 1000),
      ],
      { kind: "all" },
    );
    const items = NotificationCenterService.buildRecentOperations(store, 10)[0].items;
    expect(items.map((r) => r.summary)).toEqual(["得意先B 3,000 円", "得意先B 1,000 円"]);
    expect(items[1].occurredAt.toISOString()).toBe("2026-08-18T15:00:00.000Z");
  });
});

const PARTNER = {
  partnerId: C.CustomerId,
  partnerName: "",
  isSupplier: false,
  isCustomer: false,
  receivableOpen: 0,
  payableOpen: 0,
  unassignedReceivableTaxExcluded: 0,
  unassignedReceivableTaxIncluded: 0,
  unassignedPayableTaxExcluded: 0,
  unassignedPayableTaxIncluded: 0,
  depositBalance: 0,
  prepaidBalance: 0,
  purchaseCount: 0,
  payableTargetTotal: 0,
  salesCount: 0,
  receivableTargetTotal: 0,
};
