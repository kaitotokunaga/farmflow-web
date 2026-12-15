// 責務: 清算・伝票の store の問い合わせを固定する。WinUI 版 SettlementQueryTests（FarmFlow.Domain.Tests/SettlementQueryTests.cs）5 件の移植（ほかの 4 件は結合テストへ移した。残りは清算 4 の 1 件）
import { describe, expect, it } from "vitest";
import { SettlementEntryKind } from "../enums/domain-enums";
import { createSettlementEntry } from "../entities/inventory-and-settlements";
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
});
