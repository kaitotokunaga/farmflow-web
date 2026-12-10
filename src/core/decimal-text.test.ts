// 責務: 十進数の文字列入力の検証を固定する（仕入の入力検証テストから移した期待値）
import { describe, expect, it } from "vitest";

import { Decimal } from "@/core/decimal";

import { DecimalText } from "./decimal-text";

describe("DecimalText", () => {
  it("空・空白は null、数値は Decimal、負数・小数も通る", () => {
    expect(DecimalText.parse("")).toBeNull();
    expect(DecimalText.parse("  ")).toBeNull();
    expect(DecimalText.parse("1.5")!.eq(Decimal.parse("1.5"))).toBe(true);
    expect(DecimalText.parse("-2")!.eq(Decimal.parse("-2"))).toBe(true);
  });
  it("数値でなければ拒む", () => {
    expect(DecimalText.safeParse("abc").error?.issues[0].message).toBe("数値で入力してください。");
  });
  it("整数 14 桁・小数 4 桁まで（末尾の 0 は数えない）。越えれば拒む", () => {
    const digits = "整数は14桁、小数は4桁までで入力してください。";
    expect(DecimalText.parse("1.0001")!.eq(Decimal.parse("1.0001"))).toBe(true);
    expect(DecimalText.parse("1.50000")!.eq(Decimal.parse("1.5"))).toBe(true);
    expect(DecimalText.parse("-99999999999999.9999")!.toString()).toBe("-99999999999999.9999");
    expect(DecimalText.safeParse("1.00005").error?.issues[0].message).toBe(digits);
    expect(DecimalText.safeParse("100000000000000").error?.issues[0].message).toBe(digits);
    expect(DecimalText.safeParse("-100000000000000").error?.issues[0].message).toBe(digits);
  });
});
