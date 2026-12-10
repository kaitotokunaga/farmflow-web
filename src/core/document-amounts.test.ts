// 責務: 伝票明細の金額・合計・表示行の結果を固定する。WinUI 版 DocumentAmountServiceTests・DocumentTotalsDisplayTests の期待値の移し先（「数量 0 = 未確定」は「null = 未確定」に読み替える）
import { describe, expect, it } from "vitest";
import { Decimal } from "@/core/decimal";
import { AMOUNT_UNCONFIRMED, documentTotals, formatLineAmount, lineAmount, totalLines } from "./document-amounts";

const d = Decimal.parse;

describe("lineAmount", () => {
  it("負の数量・小数の単価を扱う", () => {
    expect(lineAmount(d("-2"), d("100"), "floor")).toBe(-200);
    expect(lineAmount(d("2"), d("-100"), "floor")).toBe(-200);
    expect(lineAmount(d("1.5"), d("101.25"), "ceiling")).toBe(152);
  });
  it("端数は伝票の規則で丸める", () => {
    expect(lineAmount(d("1.5"), d("101"), "floor")).toBe(151);
    expect(lineAmount(d("1.5"), d("101"), "ceiling")).toBe(152);
  });
  it("小数の桁が多い積", () => {
    expect(lineAmount(d("1.5000"), d("0.333333"), "round_half_up")).toBe(0);
    expect(lineAmount(d("1.5000"), d("0.333334"), "round_half_up")).toBe(1);
    expect(lineAmount(d("-1.5000"), d("0.333334"), "floor")).toBe(-1);
  });
  it("数量が未確定（null）なら金額も未確定", () => {
    expect(lineAmount(null, d("80"), "floor")).toBeNull();
  });
});

describe("documentTotals", () => {
  it("外税と内税を分けて足す", () => {
    expect(
      documentTotals([
        { lineAmount: 100, unitPriceTaxMode: "exclusive" },
        { lineAmount: 200, unitPriceTaxMode: "inclusive" },
      ]),
    ).toEqual({ taxExcluded: 100, taxIncluded: 200, unconfirmed: false });
  });
  it("未確定の行は足さず、伝票を未確定にする", () => {
    expect(
      documentTotals([
        { lineAmount: 100, unitPriceTaxMode: "exclusive" },
        { lineAmount: null, unitPriceTaxMode: "exclusive" },
      ]),
    ).toEqual({ taxExcluded: 100, taxIncluded: 0, unconfirmed: true });
  });
  it("明細がなければ 0", () => {
    expect(documentTotals([])).toEqual({ taxExcluded: 0, taxIncluded: 0, unconfirmed: false });
  });
});

describe("表示", () => {
  it("totalLines は外税だけ・内税だけ・混在・全部 0", () => {
    const t = (taxExcluded: number, taxIncluded: number) =>
      totalLines({ taxExcluded, taxIncluded, unconfirmed: false });
    expect(t(500, 0)).toEqual(["外税 500 円"]);
    expect(t(0, 300)).toEqual(["内税 300 円"]);
    expect(t(1000, 2000)).toEqual(["外税 1,000 円", "内税 2,000 円"]);
    expect(t(0, 0)).toEqual(["外税 0 円"]);
  });
  it("totalLines は未確定なら「未確定」だけ", () => {
    expect(totalLines({ taxExcluded: 100, taxIncluded: 0, unconfirmed: true })).toEqual([AMOUNT_UNCONFIRMED]);
  });
  it("formatLineAmount", () => {
    expect(formatLineAmount(999, "exclusive")).toBe("外税 999 円");
    expect(formatLineAmount(888, "inclusive")).toBe("内税 888 円");
    expect(formatLineAmount(-0, "exclusive")).toBe("外税 0 円");
    expect(formatLineAmount(null, "exclusive")).toBe("未確定");
  });
});
