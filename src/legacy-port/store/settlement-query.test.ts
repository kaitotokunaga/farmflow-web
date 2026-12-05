// 責務: 清算・伝票の store の問い合わせを固定する。WinUI 版 SettlementQueryTests（FarmFlow.Domain.Tests/SettlementQueryTests.cs）5 件の移植
import { describe, expect, it } from "vitest";
import { Decimal } from "@/core/decimal";
import { PurchaseKind, SettlementEntryKind } from "../enums/domain-enums";
import { createSettlementAllocation, createSettlementEntry } from "../entities/inventory-and-settlements";
import { createPartner } from "../entities/masters";
import { purchase, standardLine, TestCatalog } from "../testing/test-catalog";

const C = TestCatalog;
const one = Decimal.fromInt(1);

describe("SettlementQueryTests", () => {
  it("QuerySettlementsForUnit_returns_offsets_and_carryovers", () => {
    const store = C.create();
    const unitId = store.newId();
    const otherId = store.newId();
    store.upsertSettlement(
      createSettlementEntry({
        id: store.newId(),
        kind: SettlementEntryKind.Offset,
        entryDate: "2026-08-01",
        primaryPartnerId: C.CustomerId,
        amount: 100,
        receivableUnitId: unitId,
        payableUnitId: otherId,
      }),
      false,
    );
    store.upsertSettlement(
      createSettlementEntry({
        id: store.newId(),
        kind: SettlementEntryKind.Receipt,
        entryDate: "2026-08-02",
        primaryPartnerId: C.CustomerId,
        amount: 50,
      }),
      false,
    );

    const forUnit = store.querySettlementsForUnit(unitId);
    expect(forUnit).toHaveLength(1);
    expect(forUnit[0].kind).toBe(SettlementEntryKind.Offset);
  });

  it("QueryCashEntriesForPartner_filters_kind", () => {
    const store = C.create();
    store.upsertSettlement(
      createSettlementEntry({
        id: store.newId(),
        kind: SettlementEntryKind.Receipt,
        entryDate: "2026-08-01",
        primaryPartnerId: C.CustomerId,
        amount: 1000,
      }),
      false,
    );
    store.upsertSettlement(
      createSettlementEntry({
        id: store.newId(),
        kind: SettlementEntryKind.Disbursement,
        entryDate: "2026-08-01",
        primaryPartnerId: C.CustomerId,
        amount: 200,
      }),
      false,
    );

    expect(store.queryCashEntriesForPartner(C.CustomerId, SettlementEntryKind.Receipt)).toHaveLength(1);
    expect(store.queryCashEntriesForPartner(C.SupplierId, SettlementEntryKind.Receipt)).toHaveLength(0);
  });

  it("QueryAllocationsForUnit_and_entry", () => {
    const store = C.create();
    const unitId = store.newId();
    const entryId = store.newId();
    store.upsertAllocation(
      createSettlementAllocation({
        id: store.newId(),
        entryId,
        amount: 300,
        receivableUnitId: unitId,
        allocationDate: "2026-08-03",
      }),
    );

    expect(store.queryAllocationsForUnit(unitId)).toHaveLength(1);
    expect(store.queryAllocationsForEntry(entryId)).toHaveLength(1);
    expect(store.queryAllocationsForUnit(store.newId())).toHaveLength(0);
  });

  it("QueryPurchasesForPartner_is_purchase_kind_only", () => {
    const store = C.create();
    store.upsertPurchase(
      purchase(
        store.newId,
        "2026-08-01",
        C.SupplierId,
        "P-202608-001",
        standardLine(store.newId, C.PotatoSpecId, C.SupplierId, one, 100, 100),
      ),
    );
    const harvest = purchase(
      store.newId,
      "2026-08-02",
      C.SupplierId,
      "H-202608-001",
      standardLine(store.newId, C.PotatoSpecId, C.SupplierId, one, 100, 100),
    );
    harvest.kind = PurchaseKind.Harvest;
    store.upsertPurchase(harvest);

    expect(store.queryPurchasesForPartner(C.SupplierId)).toHaveLength(1);
    expect(store.queryPurchasesForPartner(C.CustomerId)).toHaveLength(0);
  });

  it("QueryPurchasesAssignableToPartner_includes_line_partner", () => {
    const store = C.create();
    const otherSupplier = "aaaaaaaa-0002-0002-0002-000000000099";
    store.upsertPartner(createPartner({ id: otherSupplier, name: "別仕入先", isSupplier: true }));
    store.upsertPurchase(
      purchase(
        store.newId,
        "2026-08-01",
        otherSupplier,
        "P-202608-010",
        standardLine(store.newId, C.PotatoSpecId, C.SupplierId, one, 100, 100),
      ),
    );

    expect(store.queryPurchasesForPartner(C.SupplierId)).toHaveLength(0);
    expect(store.queryPurchasesAssignableToPartner(C.SupplierId)).toHaveLength(1);
    expect(store.queryPurchasesAssignableToPartner(otherSupplier)).toHaveLength(1);
  });
});
