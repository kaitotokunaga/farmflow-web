// 責務: 十進値 Decimal（Web 版のみ。設計書 §5.1）の計算・比較・文字列変換を固定する
import { describe, expect, it } from "vitest";
import { Decimal, formatN0, formatN1, formatYen } from "./decimal";

describe("Decimal", () => {
  it("掛け算は桁数を足し、誤差が出ない", () => {
    expect(Decimal.parse("1.15").mul(Decimal.fromInt(100)).toString()).toBe("115.00");
  });

  it("1.5 と 1.50 は等しい", () => {
    expect(Decimal.parse("1.5000").eq(Decimal.parse("1.5"))).toBe(true);
  });

  it("toKey は桁数が違っても値が同じなら同じ", () => {
    expect(Decimal.parse("10").toKey()).toBe(Decimal.parse("10.00").toKey());
    expect(Decimal.parse("10.50").toKey()).toBe("10.5");
    expect(Decimal.parse("-0.0").toKey()).toBe("0");
    expect(Decimal.parse("-1.20").toKey()).toBe("-1.2");
    expect(Decimal.parse("100").toKey()).toBe("100");
  });

  it("valueOf は演算子での誤用を TypeError で止める", () => {
    const a = Decimal.ONE as unknown as number;
    const b = Decimal.ZERO as unknown as number;
    expect(() => a < b).toThrow(TypeError);
    expect(() => "" + a).toThrow(TypeError);
  });

  it("符号", () => {
    expect(Decimal.parse("-0.0001").sign()).toBe(-1);
    expect(Decimal.ZERO.sign()).toBe(0);
    expect(Decimal.ONE.sign()).toBe(1);
  });

  it("足し算は大きい方の桁数。桁が大きくても誤差なし", () => {
    expect(Decimal.parse("12345678901234.5678").add(Decimal.parse("0.0001")).toString()).toBe("12345678901234.5679");
    expect(Decimal.parse("0.1").add(Decimal.parse("0.2")).eq(Decimal.parse("0.3"))).toBe(true);
  });

  it("引き算・neg・abs・isZero", () => {
    expect(Decimal.parse("1.5").sub(Decimal.parse("2")).toString()).toBe("-0.5");
    expect(Decimal.parse("-1.5").abs().toString()).toBe("1.5");
    expect(Decimal.parse("1.5").neg().toString()).toBe("-1.5");
    expect(Decimal.parse("0.00").isZero()).toBe(true);
  });

  it("比較は数値として行う", () => {
    expect(Decimal.parse("2").compare(Decimal.parse("10"))).toBe(-1);
    expect(Decimal.parse("10").compare(Decimal.parse("2"))).toBe(1);
    expect(Decimal.parse("2.0").compare(Decimal.parse("2"))).toBe(0);
  });

  it("parse は十進の書式だけを受ける", () => {
    for (const bad of ["", "1e5", "1.", ".5", "1,000", "NaN", " 1"]) {
      expect(() => Decimal.parse(bad)).toThrow(RangeError);
    }
    expect(Decimal.parse("+1.50").toString()).toBe("1.50");
    expect(() => Decimal.fromInt(1.5)).toThrow(RangeError);
  });

  it("toString は桁数を保つ", () => {
    expect(Decimal.parse("1.50").toString()).toBe("1.50");
    expect(Decimal.parse("-0.5").toString()).toBe("-0.5");
  });

  it("formatMaxFraction は 0 から遠い方へ丸め、末尾の 0 を落とす", () => {
    expect(Decimal.parse("1.0005").formatMaxFraction(3)).toBe("1.001");
    expect(Decimal.parse("-1.0005").formatMaxFraction(3)).toBe("-1.001");
    expect(Decimal.parse("2.0000").formatMaxFraction(3)).toBe("2");
    expect(Decimal.parse("1234.5").formatMaxFraction(3)).toBe("1234.5");
    expect(Decimal.parse("1.0004").formatMaxFraction(3)).toBe("1");
    expect(Decimal.parse("0.9995").formatMaxFraction(3)).toBe("1");
    expect(Decimal.parse("-0.0004").formatMaxFraction(3)).toBe("0");
  });

  it("0 の符号と桁数は C# の decimal と同じ", () => {
    expect(Decimal.parse("-1.5").mul(Decimal.ZERO).toString()).toBe("0.0");
    expect(Decimal.parse("-0.00").toString()).toBe("0.00");
  });

  it("number と混ぜた計算は型エラー（設計書 §5.1）。実行すると TypeError", () => {
    expect(() => {
      // @ts-expect-error Decimal は + できない
      return Decimal.ONE + Decimal.ONE;
    }).toThrow(TypeError);
    expect(() => {
      // @ts-expect-error Decimal は * できない
      return Decimal.ONE * 2;
    }).toThrow(TypeError);
  });
});

// .NET（ja-JP）の decimal.ToString("N0")・("N1") と dotnet 10 で突き合わせた値
describe("Web 版のみ（formatN0・formatN1）", () => {
  it("formatN0_matches_dotnet", () => {
    expect(formatN0(Decimal.parse("1234.5"))).toBe("1,235");
    expect(formatN0(Decimal.parse("-0.5"))).toBe("-1");
    expect(formatN0(Decimal.parse("-0.4"))).toBe("0");
    expect(formatN0(Decimal.parse("1000000"))).toBe("1,000,000");
    expect(formatN0(Decimal.parse("-1234.5"))).toBe("-1,235");
    expect(formatN0(Decimal.parse("-0.04"))).toBe("0");
    expect(formatN0(Decimal.parse("2.5"))).toBe("3");
    expect(formatN0(Decimal.parse("-1234567.85"))).toBe("-1,234,568");
    expect(formatN0(Decimal.parse("-0.0"))).toBe("0");
  });

  it("formatN1_matches_dotnet", () => {
    expect(formatN1(Decimal.parse("-0.04"))).toBe("0.0");
    expect(formatN1(Decimal.parse("-0.05"))).toBe("-0.1");
    expect(formatN1(Decimal.parse("-0.4"))).toBe("-0.4");
    expect(formatN1(Decimal.parse("0.05"))).toBe("0.1");
    expect(formatN1(Decimal.parse("0.45"))).toBe("0.5");
    expect(formatN1(Decimal.parse("1234.5"))).toBe("1,234.5");
    expect(formatN1(Decimal.parse("1000000"))).toBe("1,000,000.0");
    expect(formatN1(Decimal.parse("-1234567.85"))).toBe("-1,234,567.9");
  });
});

describe("Web 版のみ（formatYen）", () => {
  it("formatYen_adds_space_yen_and_keeps_sign", () => {
    expect(formatYen(0)).toBe("0 円");
    expect(formatYen(1234567)).toBe("1,234,567 円");
    expect(formatYen(-1500)).toBe("-1,500 円");
  });
});
