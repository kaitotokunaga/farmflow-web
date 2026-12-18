import { describe, expect, it } from "vitest";

import { NON_TAXABLE_TAX_CATEGORY_ID, REDUCED_TAX_CATEGORY_ID } from "@/core/tax-categories";

import { closeSettlement, type Side, type TaxCategoryRates } from "./settlement-close";
import type { AdjustmentLine } from "./settlement-input";
import { documentLineRow } from "./settlement-text";
import { buildVersionContent, sortDocuments, type SourceDocument, type SourceLine } from "./version-content";
import type { PrintLayout, SettlementVersionSnapshot } from "./version-snapshot";

const NON = NON_TAXABLE_TAX_CATEGORY_ID;
const RED = REDUCED_TAX_CATEGORY_ID;
const STD = "12121212-1212-1212-1212-121212121203";
const PARTNER = "00000000-0000-4000-8000-000000000001";

// 種と同じ歴代の文字列（DB の numeric(5,2)）
const taxCategories: TaxCategoryRates[] = [
  { id: NON, name: "非課税", isZeroRate: true, rates: [] },
  { id: RED, name: "軽減税率", isZeroRate: false, rates: [{ effectiveFrom: "2019-10-01", ratePercent: "8.00" }] },
  { id: STD, name: "標準税率", isZeroRate: false, rates: [{ effectiveFrom: "2019-10-01", ratePercent: "10.00" }] },
];

let seq = 100;
const newId = () => `00000000-0000-4000-8000-${String(++seq).padStart(12, "0")}`;

const line = (over: Partial<SourceLine> = {}): SourceLine => ({
  lineId: newId(),
  lineNo: 1,
  itemId: "00000000-0000-4000-8000-0000000000f1",
  specId: "00000000-0000-4000-8000-0000000000f2",
  sourcePartnerId: null,
  itemName: "紅はるか",
  specName: "2L",
  usesSpecs: true,
  printSpecOnDocuments: true,
  supplierName: null,
  quantity: "10.0000",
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

const doc = (documentNumber: string, date: string, lines: SourceLine[], over: Partial<SourceDocument> = {}) => ({
  id: newId(),
  documentNumber,
  date,
  deliveryDate: null,
  memo: null,
  lines,
  ...over,
});

const adjustment = (over: Partial<AdjustmentLine> = {}): AdjustmentLine => ({
  specId: null,
  name: "運賃",
  quantity: "1",
  unitName: "",
  unitPrice: "500",
  unitPriceTaxMode: "exclusive",
  sign: "add",
  amount: 500,
  taxCategoryId: STD,
  memo: "配送",
  ...over,
});

const EMPTY_LAYOUT: PrintLayout = { mergeGroups: [], lineSpecs: [] };

const header = (side: Side, over: Partial<SettlementVersionSnapshot["header"]> = {}) => ({
  unitNumber: side === "receivable" ? "INV-202608-001" : "PAY-202608-001",
  side,
  partnerId: PARTNER,
  name: "8月分",
  issueDate: "2026-08-20",
  transferDueDate: null,
  sealChoice: "round" as const,
  deliveryStatus: "undelivered" as const,
  memo: null,
  internalMemo: null,
  ...over,
});

const closeOf = (side: Side, documents: SourceDocument[], adjustments: AdjustmentLine[]) =>
  closeSettlement({
    side,
    issueDate: "2026-08-20",
    roundingRules: [],
    taxCategories,
    documents,
    adjustments,
    allocations: [],
    offsets: [],
    carryovers: [],
    hasBeenFullySettled: false,
  });

function build(
  side: Side,
  documents: SourceDocument[],
  opts: {
    adjustments?: AdjustmentLine[];
    printLayout?: PrintLayout;
    offsets?: { offsetId: string; amount: number }[];
    header?: Partial<SettlementVersionSnapshot["header"]>;
    displayNames?: { items: ReadonlyMap<string, string>; partners: ReadonlyMap<string, string> };
  } = {},
) {
  const adjustments = opts.adjustments ?? [];
  const close = closeOf(side, documents, adjustments);
  const snapshot = buildVersionContent({
    header: header(side, opts.header),
    close,
    documents,
    adjustments,
    taxCategories,
    offsets: opts.offsets ?? [],
    printLayout: opts.printLayout ?? EMPTY_LAYOUT,
    displayNames: opts.displayNames ?? { items: new Map(), partners: new Map() },
  });
  return { snapshot, close };
}

describe("buildVersionContent", () => {
  it("清算重量が未確定の仕入は、伝票・明細・金額に未確定の印が付き、数量は総重量", () => {
    const l = line({ quantity: null, grossQuantity: "12.0000", unitPrice: "80.0000", lineAmount: null });
    const { snapshot } = build("payable", [doc("P-202608-010", "2026-08-05", [l])]);
    expect(snapshot.amounts.amountUnconfirmed).toBe(true);
    expect(snapshot.documents).toHaveLength(1);
    expect(snapshot.documents![0].amountUnconfirmed).toBe(true);
    expect(snapshot.lines).toHaveLength(1);
    expect(snapshot.lines![0].amountUnconfirmed).toBe(true);
    expect(snapshot.lines![0].quantity).toBe("12.0000");
    expect(snapshot.lines![0].amountExcludingTax).toBe(0);
  });

  it("調整行は明細と別に、符号・税率・単価税区分つきで並ぶ", () => {
    const docs = [doc("S-202608-005", "2026-08-10", [line({ quantity: "1.0000", lineAmount: 150 })])];
    const { snapshot } = build("receivable", docs, { adjustments: [adjustment()] });
    expect(snapshot.lines).toHaveLength(1);
    expect(snapshot.adjustments).toEqual([
      {
        kind: "adjustment",
        documentNumber: null,
        date: null,
        deliveryDate: null,
        name: "運賃",
        supplierName: null,
        signLabel: "加算",
        quantity: "1.0000",
        unitName: "",
        unitPrice: "500.0000",
        unitPriceTaxMode: "exclusive",
        amountExcludingTax: 500,
        contribution: 500,
        taxRatePercent: "10.00",
        taxCategoryName: "標準税率",
        taxAmount: 0,
        memo: "配送",
        auxiliaries: [],
        amountUnconfirmed: false,
      },
    ]);

    const minus = build("receivable", docs, { adjustments: [adjustment({ sign: "subtract" })] }).snapshot;
    expect(minus.adjustments![0].signLabel).toBe("減算");
    expect(minus.adjustments![0].amountExcludingTax).toBe(500);
    expect(minus.adjustments![0].contribution).toBe(-500);
  });

  it("内税の調整行は単価税区分を内税のまま持つ", () => {
    const docs = [doc("S-202608-006", "2026-08-10", [line({ quantity: "1.0000", lineAmount: 150 })])];
    const adj = adjustment({ name: "手数料", unitPrice: "1100", amount: 1100, unitPriceTaxMode: "inclusive" });
    const { snapshot } = build("receivable", docs, { adjustments: [adj] });
    expect(snapshot.adjustments![0].name).toBe("手数料");
    expect(snapshot.adjustments![0].unitPriceTaxMode).toBe("inclusive");
    expect(snapshot.adjustments![0].amountExcludingTax).toBe(1100);
    expect(snapshot.adjustments![0].taxRatePercent).toBe("10.00");
  });

  it("加算つきの販売は加算込みの単価で印字し、対象取引の表の単価は加算を含まない", () => {
    const l = line({ quantity: "2.0000", unitPrice: "150.0000", surchargeUnitPrice: 20, lineAmount: 340 });
    const d = doc("S-202608-007", "2026-08-10", [l]);
    const { snapshot } = build("receivable", [d]);
    expect(snapshot.lines![0].unitPrice).toBe("170.0000");
    expect(snapshot.lines![0].amountExcludingTax).toBe(340);
    expect(snapshot.lines![0].contribution).toBe(340);
    expect(documentLineRow("receivable", d, l, taxCategories).unitPriceText).toBe("150.0");
  });

  it("金額と税率バケットは渡した締めの結果と同じ（並びも）", () => {
    const docs = [
      doc("S-202608-008", "2026-08-10", [
        line({ lineAmount: 1500 }),
        line({ taxCategoryId: STD, lineAmount: 1000 }),
        line({ taxCategoryId: NON, lineAmount: 300 }),
      ]),
    ];
    const { snapshot, close } = build("receivable", docs, { adjustments: [adjustment()] });
    expect(snapshot.amounts).toEqual(close.amounts);
    expect(snapshot.taxBuckets).toEqual(close.taxBuckets.map((b) => ({ ...b, ratePercent: b.ratePercent.toString() })));
    expect(snapshot.taxBuckets.map((b) => b.ratePercent)).toEqual(["10.00", "8.00", "0"]);
  });

  it("伝票と明細は日付 → 番号の昇順", () => {
    const later = doc("P-202608-002", "2026-08-20", [line({ quantity: "1.0000", lineAmount: 100 })]);
    const earlier = doc("P-202608-001", "2026-08-05", [line({ quantity: "2.0000", lineAmount: 200 })]);
    const { snapshot } = build("payable", [later, earlier]);
    expect(snapshot.lines!.map((l) => l.documentNumber)).toEqual(["P-202608-001", "P-202608-002"]);
    expect(snapshot.lines![0].date).toBe("2026-08-05");
    expect(snapshot.documents!.map((d) => d.documentNumber)).toEqual(["P-202608-001", "P-202608-002"]);
  });

  it("規格は区分の既定（規格を使い帳票に印字する）か、印刷調整の上書きで出す", () => {
    const l = line();
    const d = doc("S-202608-003", "2026-08-10", [l]);
    expect(build("receivable", [d]).snapshot.lines![0].name).toBe("紅はるか：2L");

    const off = { ...d, lines: [{ ...l, printSpecOnDocuments: false }] };
    expect(build("receivable", [off]).snapshot.lines![0].name).toBe("紅はるか");

    const hidden = { mergeGroups: [], lineSpecs: [{ documentId: d.id, lineId: l.lineId, showSpec: false }] };
    expect(build("receivable", [d], { printLayout: hidden }).snapshot.lines![0].name).toBe("紅はるか");

    const shown = { mergeGroups: [], lineSpecs: [{ documentId: d.id, lineId: l.lineId, showSpec: true }] };
    expect(build("receivable", [off], { printLayout: shown }).snapshot.lines![0].name).toBe("紅はるか：2L");
  });

  it("規格を使わない区分は、帳票に印字する設定でも規格を出さない（Default_show_spec_follows_category_print_flag）", () => {
    const l = line({ usesSpecs: false });
    expect(build("receivable", [doc("S-202608-004", "2026-08-10", [l])]).snapshot.lines![0].name).toBe("紅はるか");
  });

  it("支払は仕入の納品日を写し、請求は常に null", () => {
    const withDate = doc("P-202608-011", "2026-08-05", [line()], { deliveryDate: "2026-08-08" });
    const withoutDate = doc("P-202608-012", "2026-08-06", [line()]);
    const payable = build("payable", [withDate, withoutDate]).snapshot;
    expect(payable.lines![0].deliveryDate).toBe("2026-08-08");
    expect(payable.lines![1].deliveryDate).toBeNull();

    const receivable = build("receivable", [doc("S-202608-010", "2026-08-10", [line()])]).snapshot;
    expect(receivable.lines![0].deliveryDate).toBeNull();
  });

  it("請求の振込期日を header から写す", () => {
    const { snapshot } = build("receivable", [], { header: { transferDueDate: "2026-09-05" } });
    expect(snapshot.header.transferDueDate).toBe("2026-09-05");
  });

  it("仕入先は請求だけ写す。相殺は空、印刷調整は渡した値の写し、伝票の行は外税の和とメモ", () => {
    const l = line({ supplierName: "仕入先A", auxiliaries: [{ name: "箱", quantity: "80", unitName: "個" }] });
    const d = doc("S-202608-020", "2026-08-10", [l, line({ unitPriceTaxMode: "inclusive", lineAmount: 1100 })], {
      memo: "販売ヘッダメモ",
    });
    const layout: PrintLayout = {
      mergeGroups: [],
      lineSpecs: [{ documentId: d.id, lineId: l.lineId, showSpec: true }],
    };
    const receivable = build("receivable", [d], { printLayout: layout }).snapshot;
    expect(receivable.lines![0].supplierName).toBe("仕入先A");
    expect(receivable.lines![0].auxiliaries).toEqual([{ name: "箱", quantity: "80.0000", unitName: "個" }]);
    expect(receivable.lines![0].taxRatePercent).toBe("8.00");
    expect(receivable.lines![0].taxCategoryName).toBe("軽減税率");
    expect(receivable.lines![0]).toMatchObject({ kind: "line", signLabel: null, taxAmount: 0 });
    expect(receivable.offsets).toEqual([]);
    const O = "0198f3a0-0000-7000-8000-000000000001";
    expect(build("receivable", [d], { offsets: [{ offsetId: O, amount: 2500 }] }).snapshot.offsets).toEqual([
      { offsetId: O, amount: 2500 },
    ]);
    expect(receivable.printLayout).toEqual(layout);
    expect(receivable.printLayout).not.toBe(layout);
    expect(receivable.documents).toEqual([
      {
        documentNumber: "S-202608-020",
        date: "2026-08-10",
        amountExcludingTax: 1500,
        amountUnconfirmed: false,
        memo: "販売ヘッダメモ",
      },
    ]);
    expect(build("payable", [d]).snapshot.lines![0].supplierName).toBeNull();
  });
});

describe("buildVersionContent のマージ", () => {
  const mergeGroup = (
    members: { documentId: string; lineId: string }[],
    over: Partial<PrintLayout["mergeGroups"][number]> = {},
  ) => ({
    id: newId(),
    sortOrder: 0,
    displayDate: null,
    displayItemId: null,
    displayPartnerId: null,
    memo: null,
    showSpec: false,
    members: members.map((m) => ({ ...m, specId: newId(), sourcePartnerId: null })),
    ...over,
  });

  it("マージは内訳を出さず 1 行で、元の伝票は変えない（Merge_prints_single_line_without_nested_and_does_not_change_source）", () => {
    const ITEM = newId();
    const lines = [
      line({ itemName: "シルクスイート", quantity: "10.0000", unitPrice: "150.0000", lineAmount: 1500, memo: "A" }),
      line({ itemName: "シルクスイート", quantity: "5.0000", unitPrice: "200.0000", lineAmount: 1000, memo: "B" }),
    ];
    const d = doc("S-202608-002", "2026-08-12", lines);
    const before = structuredClone(d);
    const group = mergeGroup(
      lines.map((l) => ({ documentId: d.id, lineId: l.lineId })),
      { displayItemId: ITEM, displayDate: "2026-08-12", memo: "まとめ" },
    );
    const { snapshot } = build("receivable", [d], {
      printLayout: { mergeGroups: [group], lineSpecs: [] },
      displayNames: { items: new Map([[ITEM, "紅はるか"]]), partners: new Map() },
    });
    expect(snapshot.lines).toHaveLength(1);
    expect(snapshot.lines![0]).toMatchObject({
      kind: "merge",
      name: "紅はるか",
      quantity: "15.0000",
      unitPrice: "167.0000",
      amountExcludingTax: 2500,
      memo: "まとめ",
    });
    expect(snapshot.lines!.some((l) => l.kind === "nested")).toBe(false);
    expect(d).toEqual(before);
  });

  const mergedPayable = (deliveryA: string, deliveryB: string) => {
    const one = () => [line({ quantity: "1.0000", lineAmount: 100 })];
    const a = doc("P-202608-013", "2026-08-05", one(), { deliveryDate: deliveryA });
    const b = doc("P-202608-014", "2026-08-06", one(), { deliveryDate: deliveryB });
    const group = mergeGroup(
      [a, b].map((x) => ({ documentId: x.id, lineId: x.lines[0].lineId })),
      { displayDate: "2026-08-06" },
    );
    return build("payable", [a, b], { printLayout: { mergeGroups: [group], lineSpecs: [] } }).snapshot;
  };

  it("支払のマージの納品日は、メンバーで違えば空（Payable_merge_delivery_date_is_blank_when_members_differ）", () => {
    const snapshot = mergedPayable("2026-08-08", "2026-08-09");
    expect(snapshot.lines).toHaveLength(1);
    expect(snapshot.lines![0].kind).toBe("merge");
    expect(snapshot.lines![0].deliveryDate).toBeNull();
  });

  it("支払のマージの納品日は、メンバーで同じなら出す（Payable_merge_delivery_date_prints_when_members_match）", () => {
    const snapshot = mergedPayable("2026-08-08", "2026-08-08");
    expect(snapshot.lines).toHaveLength(1);
    expect(snapshot.lines![0].kind).toBe("merge");
    expect(snapshot.lines![0].deliveryDate).toBe("2026-08-08");
  });
});

describe("sortDocuments", () => {
  it("日付 → 番号の昇順で、元の並びは変えない", () => {
    const a = doc("P-202608-002", "2026-08-05", []);
    const b = doc("P-202608-001", "2026-08-05", []);
    const c = doc("P-202608-000", "2026-08-06", []);
    const input = [c, a, b];
    expect(sortDocuments(input).map((d) => d.documentNumber)).toEqual(["P-202608-001", "P-202608-002", "P-202608-000"]);
    expect(input[0]).toBe(c);
  });
});
