// 責務: 仕入の版のスナップショットの形の確認
import { describe, expect, it } from "vitest";

import { PurchaseSnapshot } from "./version-snapshot";

const ID = "11111111-1111-1111-1111-111111111111";
const line = (n: number, auxiliaries: unknown[] = []) => ({
  id: ID,
  lineNo: n,
  specId: ID,
  partnerId: ID,
  grossQuantity: "10.5",
  inboundQuantity: "10.5",
  quantity: null,
  unitPrice: "100",
  unitPriceTaxMode: "exclusive",
  taxCategoryId: ID,
  lineAmount: null,
  memo: null,
  internalMemo: null,
  auxiliaries,
});
const snapshot = () => ({
  kind: "purchase",
  documentNumber: "P-202612-001",
  purchaseDate: "2026-12-06",
  deliveryDate: null,
  partnerId: ID,
  roundingMethod: "floor",
  invoiceRegistrationConfirmed: true,
  memo: null,
  internalMemo: null,
  settlementUnitId: null,
  voidedAt: null,
  lines: [line(1, [{ auxiliaryQuantityTypeId: ID, name: "箱", unitName: "個", quantity: "3" }]), line(2)],
});

describe("PurchaseSnapshot", () => {
  it("明細 2 件・付帯 1 件が通る", () => {
    expect(PurchaseSnapshot.safeParse(snapshot()).success).toBe(true);
  });
  it("明細の quantity の欠けは拒む（null は未確定で通る）", () => {
    const s = snapshot();
    delete (s.lines[0] as Partial<ReturnType<typeof line>>).quantity;
    expect(PurchaseSnapshot.safeParse(s).success).toBe(false);
  });
  it("数量が数値型だと拒む", () => {
    const s = snapshot();
    (s.lines[1] as { inboundQuantity: unknown }).inboundQuantity = 10;
    expect(PurchaseSnapshot.safeParse(s).success).toBe(false);
  });
});
