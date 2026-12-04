// 責務: 金額・税額の端数処理（MoneyRounding）の結果を固定する。WinUI 版 MoneyRoundingTests・MoneyRoundingHistoryTests（FarmFlow.Domain.Tests）の移植と Web 版のみの検査
import { describe, expect, it } from "vitest";
import { Decimal } from "../decimal";
import { RoundingMethod, RoundingTarget } from "../enums/domain-enums";
import { createRoundingRule } from "../entities/masters";
import { resolveRoundingMethod, round, roundQuotient } from "./money-rounding";

describe("MoneyRoundingTests", () => {
  it.each([
    ["1.9", RoundingMethod.Floor, 1],
    ["-1.1", RoundingMethod.Floor, -2],
    ["1.1", RoundingMethod.Ceiling, 2],
    ["-1.9", RoundingMethod.Ceiling, -1],
    ["1.5", RoundingMethod.RoundHalfUp, 2],
    ["2.5", RoundingMethod.RoundHalfUp, 3],
    ["-1.5", RoundingMethod.RoundHalfUp, -2],
  ] as const)("Round_uses_specified_method(%s, %s)", (value, method, expected) => {
    expect(round(Decimal.parse(value), method)).toBe(expected);
  });
});

describe("Web 版のみ", () => {
  it("bucket_style_quotient_folds_percent_denominator", () => {
    const D = Decimal.parse;
    // inc=0, ex=1000, rate=10: 税 = |0×100 + 1000×110| × 10 ÷ (100×110)
    const gross1 = D("0")
      .mul(D("100"))
      .add(D("1000").mul(D("110")));
    expect(roundQuotient(gross1.mul(D("10")), D("11000"), RoundingMethod.Floor)).toBe(100);
    expect(roundQuotient(gross1, D("100"), RoundingMethod.Floor)).toBe(1100);
    // inc=1080, ex=0, rate=8: 税 = 1080×100×8 ÷ (100×108)
    const gross2 = D("1080")
      .mul(D("100"))
      .add(D("0").mul(D("108")));
    expect(roundQuotient(gross2.mul(D("8")), D("10800"), RoundingMethod.Floor)).toBe(80);
  });
});

describe("MoneyRoundingHistoryTests", () => {
  it("Resolve_rounding_uses_latest_rule_on_or_before_date", () => {
    const rules = [
      createRoundingRule({
        target: RoundingTarget.Receivable,
        method: RoundingMethod.Floor,
        effectiveFrom: "2020-01-01",
      }),
      createRoundingRule({
        target: RoundingTarget.Receivable,
        method: RoundingMethod.Ceiling,
        effectiveFrom: "2026-04-01",
      }),
    ];
    expect(resolveRoundingMethod(rules, RoundingTarget.Receivable, "2026-03-31")).toBe(RoundingMethod.Floor);
    expect(resolveRoundingMethod(rules, RoundingTarget.Receivable, "2026-04-01")).toBe(RoundingMethod.Ceiling);
  });

  it("Resolve_rounding_defaults_when_no_rule", () => {
    expect(resolveRoundingMethod([], RoundingTarget.Receivable, "2026-01-01")).toBe(RoundingMethod.Ceiling);
    expect(resolveRoundingMethod([], RoundingTarget.Payable, "2026-01-01")).toBe(RoundingMethod.Floor);
  });

  it("Boundary_zero_and_integer_are_unchanged", () => {
    expect(round(Decimal.parse("0"), RoundingMethod.Floor)).toBe(0);
    expect(round(Decimal.parse("0"), RoundingMethod.Ceiling)).toBe(0);
    expect(round(Decimal.parse("1"), RoundingMethod.Floor)).toBe(1);
    expect(round(Decimal.parse("1"), RoundingMethod.Ceiling)).toBe(1);
  });
});

describe("MoneyRounding（Web 版のみ）", () => {
  it("roundQuotient_exact_rational", () => {
    // 税額 = 1080 × 8 ÷ 108 = 80（割り切れる）、1000 × 8 ÷ 108 = 74.07…
    expect(roundQuotient(Decimal.fromInt(1080 * 8), Decimal.fromInt(108), RoundingMethod.Floor)).toBe(80);
    expect(roundQuotient(Decimal.fromInt(8000), Decimal.fromInt(108), RoundingMethod.Ceiling)).toBe(75);
    expect(round(Decimal.parse("1.15").mul(Decimal.fromInt(100)), RoundingMethod.Floor)).toBe(115);
  });

  it("roundQuotient_negative_denominator", () => {
    expect(roundQuotient(Decimal.fromInt(7), Decimal.fromInt(-2), RoundingMethod.Floor)).toBe(-4);
    expect(roundQuotient(Decimal.fromInt(7), Decimal.fromInt(-2), RoundingMethod.Ceiling)).toBe(-3);
    expect(roundQuotient(Decimal.fromInt(7), Decimal.fromInt(-2), RoundingMethod.RoundHalfUp)).toBe(-4);
    expect(roundQuotient(Decimal.fromInt(-7), Decimal.fromInt(-2), RoundingMethod.Floor)).toBe(3);
  });

  it("round_throws_outside_int32", () => {
    expect(() => round(Decimal.parse("2147483648"), RoundingMethod.Floor)).toThrow(RangeError);
    expect(round(Decimal.parse("-2147483648.5"), RoundingMethod.Ceiling)).toBe(-2147483648);
    expect(() => roundQuotient(Decimal.ONE, Decimal.ZERO, RoundingMethod.Floor)).toThrow(RangeError);
  });
});
