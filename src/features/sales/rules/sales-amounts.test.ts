// 責務: 販売明細の金額・合計の結果を固定する。WinUI 版 DocumentAmountServiceTests（ApplySales 3 件）の期待値の移し先
import { describe, expect, it } from "vitest";
import { Decimal } from "@/core/decimal";
import { documentTotals, lineAmount } from "@/core/document-amounts";
import { salesLineAmount, salesSurchargeAmount } from "./sales-amounts";

const d = Decimal.parse;

describe("salesLineAmount", () => {
  it("単価 + 加算単価に数量を掛けて一度だけ丸める", () => {
    expect(salesLineAmount(d("1.5"), d("101"), 1, "ceiling")).toBe(153);
  });
  it("内税でも加算は金額に入る", () => {
    expect(salesLineAmount(d("2"), d("100"), 10, "floor")).toBe(220);
  });
  it("加算なしは lineAmount と同じ", () => {
    expect(salesLineAmount(d("1.5"), d("101"), null, "ceiling")).toBe(lineAmount(d("1.5"), d("101"), "ceiling"));
  });
});

describe("販売の合計", () => {
  it("外税と内税を分けて足す", () => {
    const lines = [
      { lineAmount: salesLineAmount(d("1"), d("100"), null, "floor"), unitPriceTaxMode: "exclusive" as const },
      { lineAmount: salesLineAmount(d("2"), d("150"), null, "floor"), unitPriceTaxMode: "inclusive" as const },
    ];
    expect(documentTotals(lines)).toMatchObject({ taxExcluded: 100, taxIncluded: 300 });
  });
});

describe("加算の金額と合計（WinUI の ApplySales の期待値）", () => {
  it("加算の金額は加算単価 × 数量を丸める", () => {
    expect(salesSurchargeAmount(d("1.5"), 1, "ceiling")).toBe(2);
    expect(salesSurchargeAmount(d("2"), 10, "floor")).toBe(20);
  });
  it("外税の明細は外税の合計だけに入る（153）", () => {
    const t = documentTotals([
      { lineAmount: salesLineAmount(d("1.5"), d("101"), 1, "ceiling"), unitPriceTaxMode: "exclusive" },
    ]);
    expect(t).toMatchObject({ taxExcluded: 153, taxIncluded: 0 });
  });
  it("内税の加算は内税の合計に残る（220）", () => {
    const t = documentTotals([
      { lineAmount: salesLineAmount(d("2"), d("100"), 10, "floor"), unitPriceTaxMode: "inclusive" },
    ]);
    expect(t).toMatchObject({ taxExcluded: 0, taxIncluded: 220 });
  });
});
