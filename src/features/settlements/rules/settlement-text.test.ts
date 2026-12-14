import { describe, expect, it } from "vitest";

import { Decimal } from "@/core/decimal";
import { formatLineAmount } from "@/core/document-amounts";
import { NON_TAXABLE_TAX_CATEGORY_ID, REDUCED_TAX_CATEGORY_ID } from "@/core/tax-categories";

import type { CloseResult, TaxCategoryRates } from "./settlement-close";
import {
  adjustmentRowAmountText,
  cashDisplayLabel,
  documentLineRow,
  listAmountText,
  pickerDocumentText,
  pickerTotalText,
  rateTargetLabel,
  summaryLines,
  summaryYen,
  taxRateText,
} from "./settlement-text";
import type { SourceDocument, SourceLine } from "./version-content";

const d = Decimal.parse;
const NON = NON_TAXABLE_TAX_CATEGORY_ID;
const RED = REDUCED_TAX_CATEGORY_ID;
const STD = "12121212-1212-1212-1212-121212121203";
const taxCategories: TaxCategoryRates[] = [
  { id: NON, name: "非課税", isZeroRate: true, rates: [] },
  { id: RED, name: "軽減税率", isZeroRate: false, rates: [{ effectiveFrom: "2019-10-01", ratePercent: "8.00" }] },
  {
    id: STD,
    name: "標準税率",
    isZeroRate: false,
    rates: [
      { effectiveFrom: "2019-10-01", ratePercent: "10.00" },
      { effectiveFrom: "2026-09-01", ratePercent: "12.50" },
    ],
  },
];

const line = (over: Partial<SourceLine> = {}): SourceLine => ({
  lineId: "00000000-0000-4000-8000-000000000011",
  lineNo: 1,
  itemName: "紅はるか",
  specName: "2L",
  usesSpecs: true,
  printSpecOnDocuments: true,
  supplierName: null,
  quantity: "12.3456",
  grossQuantity: null,
  unitName: "kg",
  unitPrice: "150.0000",
  surchargeUnitPrice: null,
  lineAmount: 1500,
  unitPriceTaxMode: "exclusive",
  taxCategoryId: RED,
  memo: null,
  auxiliaries: [],
  ...over,
});
const doc = (lines: SourceLine[], date = "2026-08-05"): SourceDocument => ({
  id: "00000000-0000-4000-8000-000000000001",
  documentNumber: "S-202608-001",
  date,
  deliveryDate: null,
  memo: null,
  lines,
});

const bucket = (taxCategoryId: string, name: string, rate: string, taxExcluded: number, taxAmount: number) => ({
  taxCategoryId,
  name,
  ratePercent: d(rate),
  taxExcluded,
  taxAmount,
  taxIncluded: taxExcluded + taxAmount,
});
const close = (
  over: Partial<CloseResult["amounts"]>,
  taxBuckets: CloseResult["taxBuckets"],
  difference = 0,
): CloseResult => ({
  amounts: {
    documentsTotal: 0,
    adjustmentsTotal: 0,
    taxTotal: 0,
    clearingAmount: 0,
    offsetAmount: 0,
    carryoverAmount: 0,
    targetAmount: 0,
    amountUnconfirmed: false,
    ...over,
  },
  taxBuckets,
  state: {
    allocatedTotal: 0,
    difference,
    cashProgress: "unpaid",
    needsSettlement: false,
    hasBeenFullySettled: false,
    resetsDelivery: false,
  },
});

describe("taxRateText", () => {
  it("区分名と率（0.#）。0% の区分は名前だけ", () => {
    expect(taxRateText({ name: "標準税率", isZeroRate: false }, d("10"))).toBe("標準税率 (10%)");
    expect(taxRateText({ name: "標準税率", isZeroRate: false }, d("10.00"))).toBe("標準税率 (10%)");
    expect(taxRateText({ name: "特別", isZeroRate: false }, d("8.5"))).toBe("特別 (8.5%)");
    expect(taxRateText({ name: "非課税", isZeroRate: true }, Decimal.ZERO)).toBe("非課税");
  });
});

describe("documentLineRow", () => {
  it("日付・品目・数量（0.###）・単価（N1）・取引日の税率・金額", () => {
    const row = documentLineRow("receivable", doc([line()]), line(), taxCategories);
    expect(row).toEqual({
      documentNumber: "S-202608-001",
      dateText: "2026/08/05",
      supplierName: "—",
      itemText: "紅はるか：2L",
      quantityText: "12.346kg",
      unitPriceText: "150.0",
      taxRateText: "軽減税率 (8%)",
      amountText: "外税 1,500 円",
    });
    expect(
      documentLineRow("receivable", doc([]), line({ quantity: "2.000", specName: null }), taxCategories),
    ).toMatchObject({
      quantityText: "2kg",
      itemText: "紅はるか",
    });
    expect(formatLineAmount(1500, "exclusive")).toBe("外税 1,500 円");
  });

  it("仕入先は請求だけ。税率は取引日の歴代。区分が無ければ（税率区分なし）", () => {
    const l = line({ supplierName: "仕入先A", taxCategoryId: STD, unitPriceTaxMode: "inclusive", lineAmount: 1100 });
    expect(documentLineRow("receivable", doc([l], "2026-09-01"), l, taxCategories)).toMatchObject({
      supplierName: "仕入先A",
      taxRateText: "標準税率 (12.5%)",
      amountText: "内税 1,100 円",
    });
    expect(documentLineRow("payable", doc([l]), l, taxCategories).supplierName).toBe("");
    expect(documentLineRow("payable", doc([l]), l, []).taxRateText).toBe("(税率区分なし)");
  });

  it("未確定の明細は数量「清算重量未確定」・金額「未確定」", () => {
    const l = line({ quantity: null, grossQuantity: "12.0000", lineAmount: null });
    expect(documentLineRow("payable", doc([l]), l, taxCategories)).toMatchObject({
      quantityText: "清算重量未確定",
      amountText: "未確定",
    });
  });
});

describe("pickerDocumentText / pickerTotalText", () => {
  it("日付と合計（外税・内税）", () => {
    expect(pickerDocumentText(doc([line({ lineAmount: 1000 })]))).toBe("2026/08/05  ·  合計 外税 1,000 円");
    const mixed = doc([line({ lineAmount: 1000 }), line({ unitPriceTaxMode: "inclusive", lineAmount: 1100 })]);
    expect(pickerDocumentText(mixed)).toBe("2026/08/05  ·  合計 外税 1,000 円／内税 1,100 円");
  });

  it("未確定は、未確定の明細があり外税・内税の合計がどちらも 0 のときだけ", () => {
    const unconfirmed = doc([line({ quantity: null, lineAmount: null })]);
    expect(pickerDocumentText(unconfirmed)).toBe("2026/08/05  ·  合計 未確定");
    const partly = doc([line({ quantity: null, lineAmount: null }), line({ lineAmount: 1000 })]);
    expect(pickerDocumentText(partly)).toBe("2026/08/05  ·  合計 外税 1,000 円");
  });

  it("選んだ伝票の合計。合計が 0 で未確定だけの伝票があれば「合計  未確定」", () => {
    const confirmed = doc([line({ lineAmount: 1000 })]);
    const unconfirmed = doc([line({ quantity: null, lineAmount: null })]);
    expect(pickerTotalText([])).toBe("合計  外税 0 円");
    expect(pickerTotalText([confirmed, unconfirmed])).toBe("合計  外税 1,000 円");
    expect(pickerTotalText([unconfirmed])).toBe("合計  未確定");
  });
});

describe("金額の書式", () => {
  it("調整行は符号つき N0、サマリの絶対値は N0 円（0 は 0 円）", () => {
    expect(adjustmentRowAmountText({ sign: "add", amount: 1500 })).toBe("1,500");
    expect(adjustmentRowAmountText({ sign: "subtract", amount: 1500 })).toBe("-1,500");
    expect(adjustmentRowAmountText({ sign: "subtract", amount: 0 })).toBe("0");
    expect(summaryYen(-1200)).toBe("1,200 円");
    expect(summaryYen(0)).toBe("0 円");
  });

  it("一覧の金額は N0 か「未確定」", () => {
    expect(listAmountText({ amountUnconfirmed: false, targetAmount: 12345 })).toBe("12,345");
    expect(listAmountText({ amountUnconfirmed: true, targetAmount: 0 })).toBe("未確定");
  });

  it("税率の行のラベルは ↳{率:0.#}%対象", () => {
    expect(rateTargetLabel(d("8.00"))).toBe("↳8%対象");
    expect(rateTargetLabel(Decimal.ZERO)).toBe("↳0%対象");
  });
});

describe("summaryLines", () => {
  it("小計は取引 + 調整の税抜相当。率ごとの行は同じ率を足し、0 円を除き、率の昇順", () => {
    const result = close(
      { documentsTotal: 2800, adjustmentsTotal: 200, taxTotal: 280, clearingAmount: 3279, targetAmount: 3279 },
      [
        bucket(STD, "標準税率", "10.00", 1500, 150),
        bucket("00000000-0000-4000-8000-000000000099", "旧標準", "10", 500, 50),
        bucket(RED, "軽減税率", "8.00", 1000, 80),
        bucket(NON, "非課税", "0", 0, 0),
      ],
      3279,
    );
    expect(summaryLines(result)).toEqual({
      subtotal: "3,000 円",
      subtotalByRate: [
        { label: "↳8%対象", amount: "1,000 円" },
        { label: "↳10%対象", amount: "2,000 円" },
      ],
      tax: "280 円",
      taxByRate: [
        { label: "↳8%対象", amount: "80 円" },
        { label: "↳10%対象", amount: "200 円" },
      ],
      total: "3,279 円",
      target: "3,279 円",
      remaining: "3,279 円",
    });
  });

  it("0% の区分は小計にだけ出る。負の値は符号つき（WinUI の N0 円）", () => {
    const result = close(
      { documentsTotal: 300, adjustmentsTotal: -500, taxTotal: -20, clearingAmount: -220, targetAmount: -220 },
      [bucket(NON, "非課税", "0", 300, 0), bucket(STD, "標準税率", "10.00", -200, -20)],
      -220,
    );
    const lines = summaryLines(result);
    expect(lines.subtotal).toBe("-200 円");
    expect(lines.subtotalByRate).toEqual([
      { label: "↳0%対象", amount: "300 円" },
      { label: "↳10%対象", amount: "-200 円" },
    ]);
    expect(lines.taxByRate).toEqual([{ label: "↳10%対象", amount: "-20 円" }]);
    expect(lines.remaining).toBe("-220 円");
  });

  it("未確定なら小計・消費税・合計・対象額・残額は「未確定」で率の行なし", () => {
    const result = close({ amountUnconfirmed: true, documentsTotal: 1000 }, [
      bucket(RED, "軽減税率", "8.00", 1000, 80),
    ]);
    expect(summaryLines(result)).toEqual({
      subtotal: "未確定",
      subtotalByRate: [],
      tax: "未確定",
      taxByRate: [],
      total: "未確定",
      target: "未確定",
      remaining: "未確定",
    });
  });
});

describe("cashDisplayLabel", () => {
  it("差額 0 で決済済み。差額があるか未確定なら未決済", () => {
    expect(cashDisplayLabel({ amountUnconfirmed: false, difference: 0 })).toBe("決済済み");
    expect(cashDisplayLabel({ amountUnconfirmed: false, difference: -100 })).toBe("未決済");
    expect(cashDisplayLabel({ amountUnconfirmed: true, difference: 0 })).toBe("未決済");
  });
});
