import { describe, expect, it } from "vitest";
import { Decimal } from "@/core/decimal";
import {
  AdjustmentReason,
  InventoryAggregationMode,
  InventoryChangeKind,
  StockLevelStatus,
} from "../enums/domain-enums";
import { createInventoryAdjustment } from "../entities/inventory-and-settlements";
import { createStockThreshold } from "../entities/stock-threshold";
import { createInventoryBalance } from "../models/read-models";
import { purchase, sale, standardLine, TestCatalog } from "../testing/test-catalog";

const D = (n: number) => Decimal.fromInt(n);

describe("InventoryChangeLogTests", () => {
  it("Sales_change_log_includes_customer", () => {
    const store = TestCatalog.create();
    store.upsertSales(
      sale(
        store.newId,
        "2026-08-01",
        TestCatalog.CustomerId,
        "S-202608-001",
        TestCatalog.PotatoSpecId,
        D(10),
        100,
        1000,
      ),
    );

    const logs = store
      .getInventoryChangeLogs(TestCatalog.PotatoItemId)
      .filter((x) => x.kind === InventoryChangeKind.Sales);
    expect(logs).toHaveLength(1);
    expect(logs[0].customerId).toBe(TestCatalog.CustomerId);
    expect(logs[0].customerName).toBe("得意先B");
    expect(logs[0].partnerId).toBe(TestCatalog.SupplierId);
  });

  it("Purchase_change_log_has_no_customer", () => {
    const store = TestCatalog.create();
    store.upsertPurchase(
      purchase(
        store.newId,
        "2026-08-01",
        TestCatalog.SupplierId,
        "P-202608-001",
        standardLine(store.newId, TestCatalog.PotatoSpecId, TestCatalog.SupplierId, D(10), 100, 1000),
      ),
    );

    const logs = store
      .getInventoryChangeLogs(TestCatalog.PotatoItemId)
      .filter((x) => x.kind === InventoryChangeKind.Purchase);
    expect(logs).toHaveLength(1);
    expect(logs[0].customerId).toBeNull();
    expect(logs[0].customerName).toBeNull();
  });

  // ---- Web 版のみ ----

  it("stocktake_log_summary_and_order", () => {
    const store = TestCatalog.create();
    store.upsertPurchase(
      purchase(
        store.newId,
        "2026-08-01",
        TestCatalog.SupplierId,
        "P-202608-001",
        standardLine(store.newId, TestCatalog.PotatoSpecId, TestCatalog.SupplierId, D(10), 100, 1000),
      ),
    );
    const adj = createInventoryAdjustment({
      id: store.newId(),
      specId: TestCatalog.PotatoSpecId,
      partnerId: TestCatalog.SupplierId,
      quantityBefore: D(1234),
      quantityAfter: Decimal.parse("1000.25"),
      quantityDelta: Decimal.parse("-233.75"),
      reason: AdjustmentReason.Discard,
      occurredAt: new Date("2026-08-05T00:00:00Z"),
    });
    store.addAdjustment(adj);
    expect(adj.createdAt).toEqual(store.now); // C# の既定 UtcNow → store.now

    const logs = store.getInventoryChangeLogs(TestCatalog.PotatoItemId);
    expect(logs.map((l) => l.kind)).toEqual([InventoryChangeKind.Stocktake, InventoryChangeKind.Purchase]);
    expect(logs[0].summary).toBe("破棄（1,234.0→1,000.3）");
    expect(logs[0].adjustmentId).toBe(adj.id);
  });

  it("inventory_cards_require_aggregates_and_build_cards", () => {
    expect(() => TestCatalog.create().getItemInventoryCards()).toThrow(/inventoryBalances/);

    const store = TestCatalog.create({
      aggregates: {
        inventoryBalances: () => [
          createInventoryBalance({
            specId: TestCatalog.PotatoSpecId,
            itemId: TestCatalog.PotatoItemId,
            itemName: "紅はるか",
            specName: "2L",
            partnerId: TestCatalog.SupplierId,
            partnerName: "仕入先A",
            unitName: "kg",
            quantity: D(5),
          }),
        ],
      },
    });
    store.upsertStockThreshold(
      createStockThreshold({
        id: store.newId(),
        itemId: TestCatalog.PotatoItemId,
        maxQuantity: D(10),
        lowQuantity: D(8),
      }),
    );
    const cards = store.getInventoryCards(InventoryAggregationMode.ByItem);
    expect(cards).toHaveLength(1);
    expect(cards[0].status).toBe(StockLevelStatus.Low);
    expect(cards[0].barRatio).toBe(0.5);
    expect(cards[0].lowMarkRatio).toBe(0.8);
    expect(cards[0].breakdown[0].shareRatio).toBe(1);
    expect(cards[0].breakdown[0].label).toBe("仕入先A：2L");
    expect(store.getInventoryCards(InventoryAggregationMode.ByItemSpec)[0].specId).toBe(TestCatalog.PotatoSpecId);
  });
});
