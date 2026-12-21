import { describe, expect, it } from "vitest";

import { Decimal } from "@/core/decimal";
import { formatLineAmount } from "@/core/document-amounts";
import { NON_TAXABLE_TAX_CATEGORY_ID, REDUCED_TAX_CATEGORY_ID } from "@/core/tax-categories";

import { cashCarryoverLabel } from "./carryover";
import { closeSettlement, type CloseResult, type TaxCategoryRates } from "./settlement-close";
import type { AdjustmentLine } from "./settlement-input";
import {
  adjustmentRowAmountText,
  adjustmentTaxOptions,
  cashDisplayLabel,
  detailCashLabel,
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
  itemId: "00000000-0000-4000-8000-0000000000f1",
  specId: "00000000-0000-4000-8000-0000000000f2",
  sourcePartnerId: null,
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

const OLD = "00000000-0000-4000-8000-000000000099";
const categories: TaxCategoryRates[] = [
  ...taxCategories,
  { id: OLD, name: "旧標準", isZeroRate: false, rates: [{ effectiveFrom: "2019-10-01", ratePercent: "10" }] },
];
const adjustment = (over: Partial<AdjustmentLine>): AdjustmentLine => ({
  specId: null,
  name: "調整",
  quantity: "1",
  unitName: "",
  unitPrice: "0",
  unitPriceTaxMode: "exclusive",
  sign: "add",
  amount: 0,
  taxCategoryId: STD,
  memo: null,
  ...over,
});
// 端数は切捨（legacy の TestCatalog と同じ）
const closeOf = (
  side: "receivable" | "payable",
  documents: SourceDocument[],
  adjustments: AdjustmentLine[] = [],
): CloseResult =>
  closeSettlement({
    side,
    issueDate: "2026-08-20",
    roundingRules: [{ target: side, effectiveFrom: "2000-01-01", method: "floor" }],
    taxCategories: categories,
    documents,
    adjustments,
    allocations: [],
    offsets: [],
    carryovers: [],
    hasBeenFullySettled: false,
  });

describe("adjustmentTaxOptions", () => {
  it("調整行の税率の選択肢は発行日の率（F-048 (3)。WinUI は今日の率）。区分が無ければ名前のまま", () => {
    const options = [
      { id: STD, name: "標準税率" },
      { id: NON, name: "非課税" },
      { id: "00000000-0000-0000-0000-000000000000", name: "消えた区分" },
    ];
    expect(adjustmentTaxOptions(options, taxCategories, "2026-08-31")).toEqual([
      { id: STD, label: "標準税率 (10%)" },
      { id: NON, label: "非課税" },
      { id: "00000000-0000-0000-0000-000000000000", label: "消えた区分" },
    ]);
    expect(adjustmentTaxOptions(options, taxCategories, "2026-09-01")[0].label).toBe("標準税率 (12.5%)");
  });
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
  it("調整行の金額は符号つき N0（減算は負）", () => {
    expect(adjustmentRowAmountText({ sign: "add", amount: 1500 })).toBe("1,500");
    expect(adjustmentRowAmountText({ sign: "subtract", amount: 1500 })).toBe("-1,500");
    expect(adjustmentRowAmountText({ sign: "subtract", amount: 0 })).toBe("0");
  });

  it("summaryYen は絶対値の N0 円（0 は 0 円）", () => {
    expect(summaryYen(-1200)).toBe("1,200 円");
    expect(summaryYen(0)).toBe("0 円");
  });

  it("一覧の金額は N0 か「未確定」", () => {
    expect(listAmountText({ amountUnconfirmed: false, targetAmount: 12345, cashCarryover: 0 })).toBe("12,345");
    expect(listAmountText({ amountUnconfirmed: true, targetAmount: 0, cashCarryover: 0 })).toBe("未確定");
    expect(listAmountText({ amountUnconfirmed: false, targetAmount: 5000, cashCarryover: 700 })).toBe("4,300");
  });

  it("税率の行のラベルは ↳{率:0.#}%対象", () => {
    expect(rateTargetLabel(d("8.00"))).toBe("↳8%対象");
    expect(rateTargetLabel(Decimal.ZERO)).toBe("↳0%対象");
  });
});

describe("決済の表示（Cash_display_prefers_needs_settlement_then_carryover の 8 行）", () => {
  // 詳細のバッジは決済の状態だけで決まる。要精算・繰越・入金の有無の列は結果を変えない
  it.each([
    ["unpaid", false, false, "未決済"],
    ["partial", false, false, "未決済"],
    ["paid", false, false, "決済済み"],
    ["partial", true, false, "未決済"],
    ["unpaid", true, false, "未決済"],
    ["paid", false, true, "決済済み"],
    ["paid", false, true, "決済済み"],
    ["paid", true, true, "決済済み"],
  ] as const)("%s（要精算 %s・繰越・入金 %s）→ %s", (progress, _needsSettlement, _hasCarryover, expected) => {
    expect(detailCashLabel(progress)).toBe(expected);
  });
});

describe("summaryLines", () => {
  it("相殺額と入金額（出金額）は絶対値の円。未確定でも値を出す", () => {
    const confirmed = closeSettlement({
      side: "receivable",
      issueDate: "2026-08-20",
      roundingRules: [{ target: "receivable", effectiveFrom: "2000-01-01", method: "floor" }],
      taxCategories: categories,
      documents: [doc([line({ taxCategoryId: NON, lineAmount: 5000 })])],
      adjustments: [],
      allocations: [{ amount: 5000 }],
      offsets: [],
      carryovers: [],
      hasBeenFullySettled: false,
    });
    expect(summaryLines(confirmed)).toMatchObject({ offset: "0 円", cash: "5,000 円" });

    const unconfirmed = closeSettlement({
      side: "payable",
      issueDate: "2026-08-20",
      roundingRules: [{ target: "payable", effectiveFrom: "2000-01-01", method: "floor" }],
      taxCategories: categories,
      documents: [doc([line({ quantity: null, lineAmount: null })])],
      adjustments: [],
      allocations: [{ amount: 3200 }],
      offsets: [],
      carryovers: [],
      hasBeenFullySettled: false,
    });
    expect(summaryLines(unconfirmed)).toMatchObject({ target: "未確定", cash: "3,200 円" });
  });

  it("繰越の受入・払出の行は {N0} 円。未確定でも出す。省略すると空", () => {
    const carryover = {
      receive: [{ label: "R-0008 からの繰越額", amount: 1200 }],
      payout: [{ label: "R-0020 への繰越額", amount: 500 }],
    };
    const expected = {
      carryoverReceive: [{ label: "R-0008 からの繰越額", amount: "1,200 円" }],
      carryoverPayout: [{ label: "R-0020 への繰越額", amount: "500 円" }],
    };
    const confirmed = closeOf("receivable", [doc([line({ taxCategoryId: NON, lineAmount: 5000 })])]);
    expect(summaryLines(confirmed, 0, carryover)).toMatchObject(expected);
    const unconfirmed = closeOf("payable", [doc([line({ quantity: null, lineAmount: null })])]);
    expect(summaryLines(unconfirmed, 0, carryover)).toMatchObject(expected);
    expect(summaryLines(confirmed)).toMatchObject({ carryoverReceive: [], carryoverPayout: [] });
  });

  it("小計は 清算額 − 税。率ごとの行は同じ率を区分をまたいで足し、0 円を除き、率の昇順", () => {
    const result = closeOf("receivable", [
      doc([
        line({ taxCategoryId: STD, lineAmount: 1500 }),
        line({ taxCategoryId: OLD, lineAmount: 500 }),
        line({ taxCategoryId: RED, lineAmount: 1000 }),
        line({ taxCategoryId: NON, lineAmount: 300 }),
      ]),
    ]);
    expect(summaryLines(result)).toEqual({
      subtotal: "3,300 円",
      subtotalByRate: [
        { label: "↳0%対象", amount: "300 円" },
        { label: "↳8%対象", amount: "1,000 円" },
        { label: "↳10%対象", amount: "2,000 円" },
      ],
      tax: "280 円",
      taxByRate: [
        { label: "↳8%対象", amount: "80 円" },
        { label: "↳10%対象", amount: "200 円" },
      ],
      total: "3,580 円",
      offset: "0 円",
      cashCarryover: null,
      cash: "0 円",
      target: "3,580 円",
      remaining: "3,580 円",
      carryoverReceive: [],
      carryoverPayout: [],
    });
  });

  it("小計は取引 + 調整の税抜相当ではなく 清算額 − 税（切捨・10%、内税の取引 105 と内税の加算調整 105 → 191 円）", () => {
    const result = closeOf(
      "receivable",
      [doc([line({ taxCategoryId: STD, unitPriceTaxMode: "inclusive", lineAmount: 105 })])],
      [adjustment({ unitPriceTaxMode: "inclusive", unitPrice: "105", amount: 105 })],
    );
    expect(result.amounts.documentsTotal + result.amounts.adjustmentsTotal).toBe(192);
    const lines = summaryLines(result);
    expect(lines.subtotal).toBe("191 円");
    expect(lines.subtotalByRate).toEqual([{ label: "↳10%対象", amount: "191 円" }]);
    expect(lines.tax).toBe("19 円");
    expect(lines.total).toBe("210 円");
  });

  it("負の値は符号つきの N0 円（WinUI と同じ）", () => {
    const result = closeOf(
      "receivable",
      [doc([line({ taxCategoryId: NON, lineAmount: 300 })])],
      [adjustment({ sign: "subtract", unitPrice: "550", amount: 550 })],
    );
    const lines = summaryLines(result);
    expect(lines.subtotal).toBe("-250 円");
    expect(lines.subtotalByRate).toEqual([
      { label: "↳0%対象", amount: "300 円" },
      { label: "↳10%対象", amount: "-550 円" },
    ]);
    expect(lines.tax).toBe("-55 円");
    expect(lines.taxByRate).toEqual([{ label: "↳10%対象", amount: "-55 円" }]);
    expect(lines.total).toBe("-305 円");
    expect(lines.remaining).toBe("-305 円");
  });

  it("未確定なら小計・消費税・合計・対象額・残額は「未確定」で率の行なし", () => {
    const result = closeOf("payable", [doc([line({ lineAmount: 1000 }), line({ quantity: null, lineAmount: null })])]);
    expect(summaryLines(result)).toEqual({
      subtotal: "未確定",
      subtotalByRate: [],
      tax: "未確定",
      taxByRate: [],
      total: "未確定",
      offset: "0 円",
      cashCarryover: null,
      cash: "0 円",
      target: "未確定",
      remaining: "未確定",
      carryoverReceive: [],
      carryoverPayout: [],
    });
  });
});

describe("入金繰越額", () => {
  it("入金繰越額は 入金額・閉じた見出しの請求額から引き、残額は変えない。0 なら行なし", () => {
    const result = closeSettlement({
      side: "receivable",
      issueDate: "2026-08-20",
      roundingRules: [{ target: "receivable", effectiveFrom: "2000-01-01", method: "floor" }],
      taxCategories: categories,
      documents: [doc([line({ taxCategoryId: NON, lineAmount: 5000 })])],
      adjustments: [],
      allocations: [{ amount: 3000 }],
      offsets: [],
      carryovers: [],
      hasBeenFullySettled: false,
    });
    expect(summaryLines(result, 700)).toMatchObject({
      cashCarryover: "- 700 円",
      cash: "2,300 円",
      target: "4,300 円",
      remaining: "2,000 円",
    });
    expect(summaryLines(result)).toMatchObject({ cashCarryover: null, cash: "3,000 円", target: "5,000 円" });
  });

  it("ラベルは side で入金繰越額／支払繰越額", () => {
    expect(cashCarryoverLabel("receivable")).toBe("入金繰越額");
    expect(cashCarryoverLabel("payable")).toBe("支払繰越額");
  });
});

describe("cashDisplayLabel / detailCashLabel", () => {
  it("一覧は差額 0 で決済済み。差額があるか未確定なら未決済", () => {
    expect(cashDisplayLabel({ amountUnconfirmed: false, difference: 0 })).toBe("決済済み");
    expect(cashDisplayLabel({ amountUnconfirmed: false, difference: -100 })).toBe("未決済");
    expect(cashDisplayLabel({ amountUnconfirmed: true, difference: 0 })).toBe("未決済");
  });

  it("詳細のバッジは決済の状態が paid のとき決済済み（対象額 −500・入金なしは詳細 決済済み、一覧 未決済）", () => {
    const result = closeOf(
      "receivable",
      [],
      [adjustment({ sign: "subtract", unitPrice: "500", amount: 500, taxCategoryId: NON })],
    );
    expect(result.amounts.targetAmount).toBe(-500);
    expect(result.state.cashProgress).toBe("paid");
    expect(detailCashLabel(result.state.cashProgress)).toBe("決済済み");
    expect(cashDisplayLabel({ amountUnconfirmed: false, difference: result.state.difference })).toBe("未決済");
    expect(detailCashLabel("partial")).toBe("未決済");
    expect(detailCashLabel("unpaid")).toBe("未決済");
  });
});
