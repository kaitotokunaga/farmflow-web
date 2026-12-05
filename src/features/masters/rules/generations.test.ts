// 責務: 世代（消費税率・端数処理）の採用と表示の単体テスト（WinUI 版 GenerationStatus・DisplayLabels と同じ結果）
import { describe, expect, it } from "vitest";

import {
  appliedRoundingLabel,
  appliedTaxRateLabel,
  classifyGeneration,
  currentFrom,
  formatPercent,
  isInitialGeneration,
} from "./generations";

const TODAY = "2026-12-05";

describe("currentFrom", () => {
  it("今日までの最大", () => expect(currentFrom(["2019-10-01", "2020-01-01", "2027-01-01"], TODAY)).toBe("2020-01-01"));
  it("今日と同じ日は採る", () => expect(currentFrom([TODAY], TODAY)).toBe(TODAY));
  it("未来日だけなら null", () => expect(currentFrom(["2027-01-01"], TODAY)).toBeNull());
});

describe("classifyGeneration", () => {
  it("未来は予約", () => expect(classifyGeneration("2027-01-01", TODAY, "2020-01-01")).toBe("scheduled"));
  it("採用中は適用中", () => expect(classifyGeneration("2020-01-01", TODAY, "2020-01-01")).toBe("current"));
  it("それより前は過去", () => expect(classifyGeneration("2019-10-01", TODAY, "2020-01-01")).toBe("past"));
});

describe("formatPercent", () => {
  it.each([
    ["8.00", "8"],
    ["8.50", "8.5"],
    ["8.25", "8.3"],
    ["8.35", "8.4"],
    ["0.00", "0"],
  ])("%s → %s", (v, want) => expect(formatPercent(v)).toBe(want));
});

describe("appliedTaxRateLabel", () => {
  it("税率0%", () => expect(appliedTaxRateLabel(true, [], TODAY)).toBe("税率0%"));
  it("予約だけなら適用中の税率なし", () =>
    expect(appliedTaxRateLabel(false, [{ ratePercent: "10.00", effectiveFrom: "2027-01-01" }], TODAY)).toBe(
      "適用中の税率なし",
    ));
  it("適用中の率と開始日", () =>
    expect(
      appliedTaxRateLabel(
        false,
        [
          { ratePercent: "8.00", effectiveFrom: "2014-04-01" },
          { ratePercent: "10.00", effectiveFrom: "2019-10-01" },
        ],
        TODAY,
      ),
    ).toBe("10%（2019-10-01〜）"));
});

describe("appliedRoundingLabel", () => {
  it("無ければ適用中なし", () => expect(appliedRoundingLabel([], TODAY)).toBe("適用中なし"));
  it("方法と開始日", () =>
    expect(appliedRoundingLabel([{ method: "floor", effectiveFrom: "2020-01-01" }], TODAY)).toBe(
      "切捨（2020-01-01〜）",
    ));
});

describe("isInitialGeneration", () => {
  it("最も古い世代は初代", () => expect(isInitialGeneration("2019-10-01", ["2019-10-01", "2027-01-01"])).toBe(true));
  it("それ以外は初代でない", () => expect(isInitialGeneration("2027-01-01", ["2019-10-01", "2027-01-01"])).toBe(false));
});
