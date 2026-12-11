import { describe, expect, it } from "vitest";
import { Decimal } from "@/core/decimal";
import { shareRatio, stockBar, stockStatus } from "./stock-level";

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
  it("数量÷上限と下限の印。0〜1 に収める。上限なしは棒なし", () => {
    expect(stockBar(D(5), { low: D(8), max: D(10) })).toEqual({ ratio: 0.5, lowMark: 0.8 });
    expect(stockBar(D(5), { low: D(8), max: null })).toBeNull();
    expect(stockBar(D(5), { low: D(8), max: D(0) })).toBeNull();
    expect(stockBar(D(20), { low: null, max: D(10) })).toEqual({ ratio: 1, lowMark: null });
    expect(stockBar(D(-3), { low: null, max: D(10) })).toEqual({ ratio: 0, lowMark: null });
    expect(stockBar(D(5), { low: D(20), max: D(10) })?.lowMark).toBe(1);
  });
});

describe("shareRatio", () => {
  it("内訳÷カード。カードが 0 以下なら 0", () => {
    expect(shareRatio(D(5), D(5))).toBe(1);
    expect(shareRatio(D(3), D(0))).toBe(0);
    expect(shareRatio(D(3), D(-1))).toBe(0);
    expect(shareRatio(D(10), D(5))).toBe(1);
    expect(shareRatio(D(-1), D(5))).toBe(0);
  });
});
