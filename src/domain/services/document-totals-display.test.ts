// 責務: 外税／内税合計の表示テキストを固定する。WinUI 版 DocumentTotalsDisplayTests（FarmFlow.Domain.Tests）の移植
import { describe, expect, it } from "vitest";
import { UnitPriceTaxMode } from "../enums/domain-enums";
import { format, formatLineAmount, formatLines } from "./document-totals-display";

describe("DocumentTotalsDisplayTests", () => {
  it("Format_exclusive_only_uses_exclusive_prefix", () => expect(format(1234, 0)).toBe("外税 1,234 円"));
  it("Format_inclusive_only_uses_inclusive_prefix", () => expect(format(0, 5678)).toBe("内税 5,678 円"));
  it("Format_mixed_uses_both_prefixes", () => expect(format(1000, 2000)).toBe("外税 1,000 円／内税 2,000 円"));
  it("Format_both_zero_uses_exclusive_zero", () => expect(format(0, 0)).toBe("外税 0 円"));
  it("FormatLines_exclusive_only", () => expect(formatLines(500, 0)).toEqual(["外税 500 円"]));
  it("FormatLines_inclusive_only", () => expect(formatLines(0, 300)).toEqual(["内税 300 円"]));
  it("FormatLines_mixed", () => expect(formatLines(100, 200)).toEqual(["外税 100 円", "内税 200 円"]));
  it("FormatLines_both_zero", () => expect(formatLines(0, 0)).toEqual(["外税 0 円"]));
  it("FormatLineAmount_exclusive", () => expect(formatLineAmount(999, UnitPriceTaxMode.Exclusive)).toBe("外税 999 円"));
  it("-0 は 0 と表示する（.NET の N0 と同じ）", () =>
    expect(formatLineAmount(-0, UnitPriceTaxMode.Exclusive)).toBe("外税 0 円"));
  it("FormatLineAmount_inclusive", () => expect(formatLineAmount(888, UnitPriceTaxMode.Inclusive)).toBe("内税 888 円"));
});
