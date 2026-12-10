import { describe, expect, it } from "vitest";
import { SalesSnapshot } from "./version-snapshot";

const ID = "11111111-1111-1111-1111-111111111111";

describe("SalesSnapshot", () => {
  it("紐づけを含むスナップショットを読める", () => {
    const snapshot = {
      documentNumber: "S-202608-001",
      salesDate: "2026-08-01",
      customerId: ID,
      roundingMethod: "floor",
      shippingStatus: "pending",
      memo: null,
      internalMemo: null,
      settlementUnitId: null,
      voidedAt: null,
      lines: [
        {
          id: ID,
          lineNo: 1,
          specId: ID,
          sourcePartnerId: null,
          quantity: "500",
          unitPrice: "100",
          unitPriceTaxMode: "exclusive",
          taxCategoryId: ID,
          surchargeTypeId: null,
          surchargeName: null,
          surchargeUnitPrice: null,
          surchargeAmount: null,
          lineAmount: 50000,
          memo: null,
          internalMemo: null,
          auxiliaries: [],
          allocations: [{ purchaseLineId: ID, purchaseDocumentNumber: "P-202608-001", partnerId: ID, quantity: "500" }],
        },
      ],
    };
    expect(SalesSnapshot.parse(snapshot).lines[0].allocations).toHaveLength(1);
  });
});
