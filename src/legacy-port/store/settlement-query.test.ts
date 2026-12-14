// 責務: 清算・伝票の store の問い合わせを固定する。WinUI 版 SettlementQueryTests（FarmFlow.Domain.Tests/SettlementQueryTests.cs）5 件の移植（仕入の 2 件は清算 1 で結合テストへ移した）
import { describe, expect, it } from "vitest";
import { SettlementEntryKind } from "../enums/domain-enums";
import { createSettlementAllocation, createSettlementEntry } from "../entities/inventory-and-settlements";
import { TestCatalog } from "../testing/test-catalog";

const C = TestCatalog;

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
});
