// 責務: 入力テキスト解析の結果を固定する。WinUI 版 DecimalInputParsingTests（FarmFlow.Domain.Tests）の移植と Web 版のみの検査
import { describe, expect, it } from "vitest";
import { Decimal } from "../decimal";
import { tryParseDecimalInput } from "./decimal-input-parsing";

describe("DecimalInputParsingTests", () => {
  it.each(["-", "+", ".", "-.", "12.", "", "   "])("TryParse_rejects_incomplete_input(%j)", (text) => {
    expect(tryParseDecimalInput(text)).toBeNull();
  });

  it.each([
    ["123.45", "123.45"],
    ["-5.5", "-5.5"],
    ["0.25", "0.25"],
    ["-0", "0"],
    ["5-", "-5"],
    ["1.5-", "-1.5"],
  ] as const)("TryParse_accepts_complete_numbers(%s, %s)", (text, expected) => {
    expect(tryParseDecimalInput(text)?.eq(Decimal.parse(expected))).toBe(true);
  });

  it("全角数字・null は解析できない", () => {
    expect(tryParseDecimalInput("１２")).toBeNull();
    expect(tryParseDecimalInput(null)).toBeNull();
  });

  it("前後の空白・桁区切り・符号を受ける", () => {
    expect(tryParseDecimalInput(" 1,000.5 ")?.toString()).toBe("1000.5");
    expect(tryParseDecimalInput("+3")?.toString()).toBe("3");
    expect(tryParseDecimalInput(".5")?.toString()).toBe("0.5");
    expect(tryParseDecimalInput("1,000.")).toBeNull();
  });
});
