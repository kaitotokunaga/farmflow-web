// 責務: 単価の引き方（resolveUnitPrice）のテスト
import { describe, expect, it } from "vitest";

import { resolveUnitPrice, type RevisionPrice } from "./unit-price";

const S = "11111111-1111-4111-8111-111111111111";
const S2 = "22222222-2222-4222-8222-222222222222";

const rev = (effectiveFrom: string, purchase: number | null, sales: number | null, specId = S): RevisionPrice => ({
  effectiveFrom,
  specId,
  purchaseUnitPrice: purchase,
  salesUnitPrice: sales,
});

describe("resolveUnitPrice", () => {
  it("改定が無ければ 0", () => {
    expect(resolveUnitPrice([], S, "2026-08-01", "purchase")).toBe(0);
    expect(resolveUnitPrice([], S, "2026-08-01", "sales")).toBe(0);
  });

  it("日付以前で、その側に値がある一番新しい改定を使う", () => {
    const prices = [rev("2026-06-15", 320, null), rev("2026-04-01", 300, 450)];
    expect(resolveUnitPrice(prices, S, "2026-03-31", "purchase")).toBe(0);
    expect(resolveUnitPrice(prices, S, "2026-04-01", "purchase")).toBe(300);
    expect(resolveUnitPrice(prices, S, "2026-06-15", "purchase")).toBe(320);
    expect(resolveUnitPrice(prices, S, "2026-06-15", "sales")).toBe(450);
    expect(resolveUnitPrice(prices, S, "2027-01-01", "sales")).toBe(450);
  });

  it("当初の改定 1 つなら、その日にも後の日にも同じ単価（旧の期待値）", () => {
    const prices = [rev("2000-01-01", 100, 150)];
    for (const d of ["2000-01-01", "2026-12-06"]) {
      expect(resolveUnitPrice(prices, S, d, "purchase")).toBe(100);
      expect(resolveUnitPrice(prices, S, d, "sales")).toBe(150);
    }
  });

  it("別の規格の値は使わない", () => {
    expect(resolveUnitPrice([rev("2026-04-01", 300, 450, S2)], S, "2026-08-01", "sales")).toBe(0);
  });
});
