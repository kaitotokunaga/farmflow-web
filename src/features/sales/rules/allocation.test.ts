import { describe, expect, it } from "vitest";
import { Decimal } from "@/core/decimal";
import { allocationTotal, changedFixedAllocation, initialAllocationQuantity, purchaseRemaining } from "./allocation";

const d = Decimal.parse;
const init = (r: string, q: string, a: string) => initialAllocationQuantity(d(r), d(q), d(a))?.toKey() ?? null;

describe("initialAllocationQuantity", () => {
  it("残りが足りれば明細の重量", () => expect(init("600", "500", "0")).toBe("500"));
  it("紐づけ済みを引く", () => expect(init("600", "500", "300")).toBe("200"));
  it("残りが少なければ残り", () => expect(init("100", "500", "0")).toBe("100"));
  it("残りが負なら null", () => expect(init("-20", "500", "0")).toBeNull());
  it("明細の重量を満たしていれば null", () => expect(init("100", "500", "500")).toBeNull());
});

describe("allocationTotal / purchaseRemaining", () => {
  it("合計", () => expect(allocationTotal([{ quantity: d("300.5") }, { quantity: d("199.5") }]).toKey()).toBe("500"));
  it("総重量から引く", () => expect(purchaseRemaining(d("1000"), d("300")).toKey()).toBe("700"));
  it("総重量が null なら 0 から数える", () => expect(purchaseRemaining(null, d("300")).toKey()).toBe("-300"));
});

describe("changedFixedAllocation（確定した明細への保存済みの紐づけは変えられない）", () => {
  const saved = [
    { salesLineId: "L1", purchaseLineId: "P1", quantity: d("300"), documentNumber: "P-209001-001" },
    { salesLineId: "L1", purchaseLineId: "P2", quantity: d("200"), documentNumber: "P-209001-002" },
  ];
  const next = (q1: string, q2: string) => [
    { salesLineId: "L1", purchaseLineId: "P1", quantity: d(q1) },
    { salesLineId: "L1", purchaseLineId: "P2", quantity: d(q2) },
  ];
  it("同じ kg のまま（末尾の 0 は見ない）なら null", () =>
    expect(changedFixedAllocation(saved, next("300.0", "200"))).toBeNull());
  it("kg が変わればその仕入の番号", () =>
    expect(changedFixedAllocation(saved, next("300", "150"))).toBe("P-209001-002"));
  it("外れれば（明細ごと消えても）その仕入の番号", () => {
    expect(changedFixedAllocation(saved, next("300", "200").slice(0, 1))).toBe("P-209001-002");
    expect(changedFixedAllocation(saved, [])).toBe("P-209001-001");
  });
  it("別の販売明細へ移すのも外したことになる", () =>
    expect(
      changedFixedAllocation(saved.slice(0, 1), [{ salesLineId: "L2", purchaseLineId: "P1", quantity: d("300") }]),
    ).toBe("P-209001-001"));
});
