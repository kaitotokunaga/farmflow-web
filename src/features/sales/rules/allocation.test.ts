import { describe, expect, it } from "vitest";
import { Decimal } from "@/core/decimal";
import { allocationTotal, initialAllocationQuantity, purchaseRemaining } from "./allocation";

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
  it("総重量があればそれから引く", () => expect(purchaseRemaining(d("1000"), d("900"), d("300")).toKey()).toBe("700"));
  it("総重量が null なら入庫重量で数える", () =>
    expect(purchaseRemaining(null, d("900"), d("300")).toKey()).toBe("600"));
});
