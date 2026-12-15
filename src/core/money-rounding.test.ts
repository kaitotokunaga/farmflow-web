// 責務: 金額・税額の端数処理と、税率・端数規則の日付時点の解決のテスト。WinUI 版 MoneyRoundingTests・MoneyRoundingHistoryTests の期待値と Web 版のみの検査
import { describe, expect, it } from "vitest";

import { Decimal } from "./decimal";
import {
  resolveRoundingMethod,
  resolveTaxRatePercent,
  roundHalfEven,
  roundQuotient,
  roundYen,
  type RoundingMethod,
} from "./money-rounding";

const D = Decimal.parse;

describe("roundYen", () => {
  it.each([
    ["1.9", "floor", 1],
    ["-1.1", "floor", -2],
    ["1.1", "ceiling", 2],
    ["-1.9", "ceiling", -1],
    ["1.5", "round_half_up", 2],
    ["2.5", "round_half_up", 3],
    ["-1.5", "round_half_up", -2],
    ["-4.5", "floor", -5],
    ["-4.5", "ceiling", -4],
    ["-4.5", "round_half_up", -5],
  ] as [string, RoundingMethod, number][])("%s を %s で丸めると %i", (value, method, expected) => {
    expect(roundYen(D(value), method)).toBe(expected);
  });

  it("0 と整数は変わらない", () => {
    expect(roundYen(D("0"), "floor")).toBe(0);
    expect(roundYen(D("0"), "ceiling")).toBe(0);
    expect(roundYen(D("1"), "floor")).toBe(1);
    expect(roundYen(D("1"), "ceiling")).toBe(1);
  });

  it("小数の積を丸める", () => {
    expect(roundYen(D("1.15").mul(Decimal.fromInt(100)), "floor")).toBe(115);
  });

  it("int32 の外は RangeError", () => {
    expect(() => roundYen(D("2147483648"), "floor")).toThrow(RangeError);
    expect(roundYen(D("-2147483648.5"), "ceiling")).toBe(-2147483648);
  });
});

describe("roundQuotient", () => {
  it("÷100 を分母に畳み込んで一度だけ丸める", () => {
    // inc=0, ex=1000, rate=10: 税 = |0×100 + 1000×110| × 10 ÷ (100×110)
    const gross1 = D("0")
      .mul(D("100"))
      .add(D("1000").mul(D("110")));
    expect(roundQuotient(gross1.mul(D("10")), D("11000"), "floor")).toBe(100);
    expect(roundQuotient(gross1, D("100"), "floor")).toBe(1100);
    // inc=1080, ex=0, rate=8: 税 = 1080×100×8 ÷ (100×108)
    const gross2 = D("1080")
      .mul(D("100"))
      .add(D("0").mul(D("108")));
    expect(roundQuotient(gross2.mul(D("8")), D("10800"), "floor")).toBe(80);
  });

  it("割り切れる・割り切れない", () => {
    expect(roundQuotient(Decimal.fromInt(1080 * 8), Decimal.fromInt(108), "floor")).toBe(80);
    expect(roundQuotient(Decimal.fromInt(8000), Decimal.fromInt(108), "ceiling")).toBe(75);
  });

  it("分母が負でも丸めの向きは変わらない", () => {
    expect(roundQuotient(Decimal.fromInt(7), Decimal.fromInt(-2), "floor")).toBe(-4);
    expect(roundQuotient(Decimal.fromInt(7), Decimal.fromInt(-2), "ceiling")).toBe(-3);
    expect(roundQuotient(Decimal.fromInt(7), Decimal.fromInt(-2), "round_half_up")).toBe(-4);
    expect(roundQuotient(Decimal.fromInt(-7), Decimal.fromInt(-2), "floor")).toBe(3);
  });

  it("分母 0 は RangeError", () => {
    expect(() => roundQuotient(Decimal.ONE, Decimal.ZERO, "floor")).toThrow(RangeError);
  });
});

describe("resolveRoundingMethod", () => {
  const rules = [
    { target: "receivable", method: "floor", effectiveFrom: "2020-01-01" },
    { target: "receivable", method: "ceiling", effectiveFrom: "2026-04-01" },
    { target: "receivable", method: "round_half_up", effectiveFrom: "2030-01-01" },
  ] as const;

  it("日付以前で一番新しい規則を使う", () => {
    expect(resolveRoundingMethod(rules, "receivable", "2026-03-31")).toBe("floor");
    expect(resolveRoundingMethod(rules, "receivable", "2026-04-01")).toBe("ceiling");
  });

  it("未来の日付の規則は使わない", () => {
    expect(resolveRoundingMethod(rules, "receivable", "2029-12-31")).toBe("ceiling");
  });

  it("別の対象の規則は使わない", () => {
    expect(resolveRoundingMethod(rules, "payable", "2026-04-01")).toBe("floor");
  });

  it("規則が無ければ請求は切上・支払は切捨", () => {
    expect(resolveRoundingMethod([], "receivable", "2026-01-01")).toBe("ceiling");
    expect(resolveRoundingMethod([], "payable", "2026-01-01")).toBe("floor");
  });
});

describe("resolveTaxRatePercent", () => {
  const rates = [
    { effectiveFrom: "2014-04-01", ratePercent: D("8") },
    { effectiveFrom: "2019-10-01", ratePercent: D("10") },
  ];

  it("日付時点の税率", () => {
    expect(resolveTaxRatePercent({ isZeroRate: false }, rates, "2019-09-30").toString()).toBe("8");
    expect(resolveTaxRatePercent({ isZeroRate: false }, rates, "2019-10-01").toString()).toBe("10");
  });

  it("区分が無い・0% の区分・歴代が無い・最初の歴代より前は 0", () => {
    expect(resolveTaxRatePercent(undefined, rates, "2026-01-01").isZero()).toBe(true);
    expect(resolveTaxRatePercent({ isZeroRate: true }, rates, "2026-01-01").isZero()).toBe(true);
    expect(resolveTaxRatePercent({ isZeroRate: false }, [], "2026-01-01").isZero()).toBe(true);
    expect(resolveTaxRatePercent({ isZeroRate: false }, rates, "2014-03-31").isZero()).toBe(true);
  });
});

describe("roundHalfEven", () => {
  it("偶数丸め（C# Math.Round の既定）で整数にする", () => {
    const r = (s: string) => roundHalfEven(Decimal.parse(s));
    expect(r("1000.5")).toBe(1000);
    expect(r("1.5")).toBe(2);
    expect(r("2.5")).toBe(2);
    expect(r("2.51")).toBe(3);
    expect(r("3000.00")).toBe(3000);
    expect(r("-1.5")).toBe(-2);
    expect(r("-2.5")).toBe(-2);
    expect(r("0.4")).toBe(0);
    expect(r("7")).toBe(7);
  });
});
