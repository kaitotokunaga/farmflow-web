// 責務: 明細金額・販売ヘッダ合計の結果を固定する。WinUI 版 DocumentAmountServiceTests（FarmFlow.Domain.Tests）の store を使わない 5 件の移植と Web 版のみの検査
import { describe, expect, it } from "vitest";
import { Decimal } from "../decimal";
import { RoundingMethod, UnitPriceTaxMode } from "../enums/domain-enums";
import { createSalesLine } from "../entities/documents";
import { TestCatalog, sale } from "../testing/test-catalog";
import { WellKnownTaxCategories } from "../well-known-tax-categories";
import { applySales, computeLineAmount } from "./document-amount-service";

const d = Decimal.parse;
let seq = 0;
const newId = () => `00000000-0000-0000-0000-${String(++seq).padStart(12, "0")}`;

describe("DocumentAmountServiceTests", () => {
  it("ComputeLineAmount_supports_negative_quantity_and_decimal_unit_price", () => {
    expect(computeLineAmount(d("-2"), d("100"), RoundingMethod.Floor)).toBe(-200);
    expect(computeLineAmount(d("2"), d("-100"), RoundingMethod.Floor)).toBe(-200);
    expect(computeLineAmount(d("1.5"), d("101.25"), RoundingMethod.Ceiling)).toBe(152);
  });

  it("Purchase_line_uses_header_rounding", () => {
    expect(computeLineAmount(d("1.5"), d("101"), RoundingMethod.Floor)).toBe(151);
    expect(computeLineAmount(d("1.5"), d("101"), RoundingMethod.Ceiling)).toBe(152);
    expect(computeLineAmount(d("10"), d("80"), RoundingMethod.Floor, true)).toBe(0);
  });

  it("Apply_sales_splits_exclusive_and_inclusive_header_totals", () => {
    const document = sale(
      newId,
      "2026-08-01",
      TestCatalog.CustomerId,
      "S-202608-002",
      TestCatalog.PotatoSpecId,
      d("1"),
      100,
      100,
    );
    document.lines.push(
      createSalesLine({
        specId: TestCatalog.PotatoSpecId,
        quantity: d("2"),
        unitPrice: d("150"),
        unitPriceTaxMode: UnitPriceTaxMode.Inclusive,
        taxCategoryId: WellKnownTaxCategories.Reduced,
      }),
    );

    applySales(document);

    expect(document.taxExcludedTotal).toBe(100);
    expect(document.taxIncludedTotal).toBe(300);
  });

  it("Apply_sales_rounds_unit_price_plus_surcharge", () => {
    const document = sale(
      newId,
      "2026-08-01",
      TestCatalog.CustomerId,
      "S-202608-001",
      TestCatalog.PotatoSpecId,
      d("1.5"),
      101,
      0,
    );
    document.roundingMethod = RoundingMethod.Ceiling;
    document.lines[0].applySurcharge = true;
    document.lines[0].surchargeUnitPrice = 1;

    applySales(document);

    expect(document.lines[0].lineAmount).toBe(153);
    expect(document.lines[0].surchargeAmount).toBe(2);
    expect(document.taxExcludedTotal).toBe(153);
    expect(document.taxIncludedTotal).toBe(0);
  });

  it("Apply_sales_inclusive_surcharge_stays_in_tax_included_total", () => {
    const document = sale(
      newId,
      "2026-08-01",
      TestCatalog.CustomerId,
      "S-202608-inc-sur",
      TestCatalog.PotatoSpecId,
      d("2"),
      100,
      0,
    );
    document.lines[0].unitPriceTaxMode = UnitPriceTaxMode.Inclusive;
    document.lines[0].applySurcharge = true;
    document.lines[0].surchargeUnitPrice = 10;

    applySales(document);

    expect(document.lines[0].lineAmount).toBe(220);
    expect(document.lines[0].surchargeAmount).toBe(20);
    expect(document.taxExcludedTotal).toBe(0);
    expect(document.taxIncludedTotal).toBe(220);
    expect(document.taxAmount).toBe(0);
  });
});

describe("DocumentAmountService（Web 版のみ）", () => {
  it("line_amount_with_many_fraction_digits", () => {
    // 1.5 × 0.333333 = 0.4999995
    expect(computeLineAmount(Decimal.parse("1.5000"), Decimal.parse("0.333333"), RoundingMethod.RoundHalfUp)).toBe(0);
    expect(computeLineAmount(Decimal.parse("1.5000"), Decimal.parse("0.333334"), RoundingMethod.RoundHalfUp)).toBe(1);
    expect(computeLineAmount(Decimal.parse("-1.5000"), Decimal.parse("0.333334"), RoundingMethod.Floor)).toBe(-1);
  });
});
