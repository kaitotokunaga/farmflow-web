import { describe, expect, it } from "vitest";
import { Decimal } from "@/core/decimal";
import { cardBar, shareRatio, stockBar, stockStatus } from "./stock-level";

const D = (n: number | string) => Decimal.parse(String(n));

describe("stockStatus", () => {
  it("下限未満は low、上限超えは over、数量が負は negative、閾値なしは normal", () => {
    expect(stockStatus(D(5), { low: D(8), max: D(10) })).toBe("low");
    expect(stockStatus(D("-0.4"), { low: D(8), max: D(10) })).toBe("negative");
    expect(stockStatus(D(11), { low: D(8), max: D(10) })).toBe("over");
    expect(stockStatus(D(5), { low: null, max: null })).toBe("normal");
    expect(stockStatus(D(5), { low: D(0), max: D(0) })).toBe("normal");
    expect(stockStatus(D(8), { low: D(8), max: D(10) })).toBe("normal");
    expect(stockStatus(D(10), { low: D(8), max: D(10) })).toBe("normal");
  });
});

describe("stockBar", () => {
  it("数量÷上限（0〜1）。上限が無ければ空の溝（比率 0）。下限の印は 0 < 下限÷上限 <= 1 のときだけ", () => {
    expect(stockBar(D(5), { low: D(8), max: D(10) })).toEqual({ ratio: 0.5, lowMark: 0.8 });
    expect(stockBar(D(5), { low: D(8), max: null })).toEqual({ ratio: 0, lowMark: null });
    expect(stockBar(D(5), { low: D(8), max: D(0) })).toEqual({ ratio: 0, lowMark: null });
    expect(stockBar(D(20), { low: null, max: D(10) })).toEqual({ ratio: 1, lowMark: null });
    expect(stockBar(D(-3), { low: null, max: D(10) })).toEqual({ ratio: 0, lowMark: null });
    expect(stockBar(D(5), { low: D(20), max: D(10) }).lowMark).toBeNull();
    expect(stockBar(D(5), { low: D(10), max: D(10) }).lowMark).toBe(1);
  });
});

describe("cardBar", () => {
  it("品目単位は上限が無くても空の溝、品目×規格は上限が無ければ棒なし", () => {
    expect(cardBar("item", D(5), { low: null, max: null })).toEqual({ ratio: 0, lowMark: null });
    expect(cardBar("spec", D(5), { low: null, max: null })).toBeNull();
    expect(cardBar("spec", D(5), { low: D(8), max: D(10) })).toEqual({ ratio: 0.5, lowMark: 0.8 });
  });
});

describe("shareRatio", () => {
  it("|内訳|÷|カード全体|。全体が 0 なら 0。0〜1 に収める", () => {
    expect(shareRatio(D(5), D(5))).toBe(1);
    expect(shareRatio(D(3), D(0))).toBe(0);
    expect(shareRatio(D(-30), D(70))).toBeCloseTo(0.4286, 4);
    expect(shareRatio(D(-10), D(-10))).toBe(1);
    expect(shareRatio(D(3), D(-1))).toBe(1);
    expect(shareRatio(D(-1), D(5))).toBeCloseTo(0.2, 10);
  });
});
