// WinUI 版 SettlementPrintMergeTests・SettlementPrintAssembler.BuildPrintLines／ToMergeLine の期待値を引き継ぐ
import { describe, expect, it } from "vitest";

import { applyMerges, type MergeSource } from "./print-merge";
import type { PrintLayout, PrintLine } from "./version-snapshot";

type Group = PrintLayout["mergeGroups"][number];

let seq = 0;
const newId = () => `00000000-0000-4000-8000-${String(++seq).padStart(12, "0")}`;
const DOC = newId();
const NO_NAMES = { items: new Map<string, string>(), partners: new Map<string, string>() };

const printLine = (over: Partial<PrintLine> = {}): PrintLine => ({
  kind: "line",
  documentNumber: "S-202608-001",
  date: "2026-08-10",
  deliveryDate: null,
  name: "紅はるか：2L",
  supplierName: null,
  signLabel: null,
  quantity: "1.0000",
  unitName: "kg",
  unitPrice: "100.0000",
  unitPriceTaxMode: "exclusive",
  amountExcludingTax: 100,
  contribution: 100,
  taxRatePercent: "8.00",
  taxCategoryName: "軽減税率",
  taxAmount: 0,
  memo: null,
  auxiliaries: [],
  amountUnconfirmed: false,
  ...over,
});

const source = (line: Partial<PrintLine> = {}, over: Partial<Omit<MergeSource, "line">> = {}): MergeSource => ({
  documentId: DOC,
  lineId: newId(),
  itemName: "紅はるか",
  specName: "2L",
  supplierName: null,
  line: printLine(line),
  ...over,
});

const group = (members: readonly MergeSource[], over: Partial<Group> = {}): Group => ({
  id: newId(),
  sortOrder: 0,
  displayDate: null,
  displayItemId: null,
  displayPartnerId: null,
  memo: null,
  showSpec: false,
  members: members.map((m) => ({ documentId: m.documentId, lineId: m.lineId, specId: newId(), sourcePartnerId: null })),
  ...over,
});

const mergeOf = (sources: MergeSource[], over: Partial<Group> = {}, side: "receivable" | "payable" = "receivable") => {
  const lines = applyMerges(sources, [group(sources, over)], NO_NAMES, side);
  expect(lines).toHaveLength(1);
  return lines[0];
};

describe("applyMerges", () => {
  it("単価は合計金額 ÷ 数量の四捨五入、数量 0 なら 0（Unit_price_is_total_divided_by_quantity）", () => {
    const m = mergeOf([
      source({ quantity: "10.0000", amountExcludingTax: 1000 }),
      source({ quantity: "0.5000", amountExcludingTax: 50 }),
    ]);
    expect(m.quantity).toBe("10.5000");
    expect(m.amountExcludingTax).toBe(1050);
    expect(m.contribution).toBe(1050);
    expect(m.unitPrice).toBe("100.0000");

    const zero = mergeOf([
      source({ quantity: "0.0000", amountExcludingTax: 60 }),
      source({ quantity: "0.0000", amountExcludingTax: 40 }),
    ]);
    expect(zero.unitPrice).toBe("0.0000");
  });

  it("日付は表示日付、無ければメンバーの一番新しい日付（Newest_date_is_max_of_members）", () => {
    const sources = [source({ date: "2026-08-01" }), source({ date: "2026-08-20" }), source({ date: "2026-08-10" })];
    expect(mergeOf(sources).date).toBe("2026-08-20");
    expect(mergeOf(sources, { displayDate: "2026-08-05" }).date).toBe("2026-08-05");
  });

  it("品目は表示品目の名前、規格表示のときはメンバーの規格を重複なしで「、」でつなぐ（Merged_item_text_uses_display_name_and_optional_specs）", () => {
    const ITEM = newId();
    const names = { items: new Map([[ITEM, "紅はるか"]]), partners: new Map<string, string>() };
    const sources = [
      source({}, { itemName: "シルクスイート", specName: "2L" }),
      source({}, { itemName: "シルクスイート", specName: "L" }),
      source({}, { itemName: "シルクスイート", specName: "2L" }),
    ];
    const run = (showSpec: boolean) =>
      applyMerges(sources, [group(sources, { displayItemId: ITEM, showSpec })], names, "receivable")[0].name;
    expect(run(false)).toBe("紅はるか");
    expect(run(true)).toBe("紅はるか：2L、紅はるか：L");
  });

  it("表示品目が無ければメンバーの最初の空でない品目名、それも無ければ —", () => {
    const a = source({}, { itemName: " ", specName: null });
    const b = source({}, { itemName: "安納芋", specName: null });
    expect(mergeOf([a, b], { showSpec: true }).name).toBe("安納芋");
    const c = source({}, { itemName: "", specName: null });
    expect(mergeOf([a, c]).name).toBe("—");
  });

  it("規格表示はグループの showSpec だけで決まり、規格の無いメンバーは品目名だけ", () => {
    const a = source({ name: "紅はるか" }, { specName: "2L" });
    const b = source({ name: "紅はるか" }, { specName: null });
    expect(mergeOf([a, b], { showSpec: true }).name).toBe("紅はるか：2L、紅はるか");
    const c = source({}, { specName: null });
    const d = source({}, { specName: null });
    expect(mergeOf([c, d], { showSpec: true }).name).toBe("紅はるか");
  });

  it("仕入先は表示仕入先の名前、無ければ先頭のメンバーの仕入先。支払は null", () => {
    const P = newId();
    const sources = [source({}, { supplierName: "仕入先A" }), source({}, { supplierName: "仕入先B" })];
    expect(mergeOf(sources).supplierName).toBe("仕入先A");
    const names = { items: new Map<string, string>(), partners: new Map([[P, "表示仕入先"]]) };
    expect(applyMerges(sources, [group(sources, { displayPartnerId: P })], names, "receivable")[0].supplierName).toBe(
      "表示仕入先",
    );
    expect(mergeOf(sources, {}, "payable").supplierName).toBeNull();
  });

  it("マージ行は伝票番号なし・メモはグループのメモ・付帯は空・税額 0・単価税区分は先頭のメンバー", () => {
    const sources = [
      source({
        memo: "A",
        unitPriceTaxMode: "inclusive",
        auxiliaries: [{ name: "箱", quantity: "1.0000", unitName: "個" }],
      }),
      source({ memo: "B", unitPriceTaxMode: "exclusive" }),
    ];
    expect(mergeOf(sources, { memo: "まとめ" })).toMatchObject({
      kind: "merge",
      documentNumber: null,
      signLabel: null,
      memo: "まとめ",
      auxiliaries: [],
      taxAmount: 0,
      unitPriceTaxMode: "inclusive",
      unitName: "kg",
      taxRatePercent: "8.00",
      taxCategoryName: "軽減税率",
      amountUnconfirmed: false,
    });
  });

  it('単位・税率・税区分名はメンバーで 1 種類のときだけ。混ざれば ""・null・""', () => {
    const m = mergeOf([
      source({ unitName: "kg", taxRatePercent: "8.00", taxCategoryName: "軽減税率" }),
      source({ unitName: "箱", taxRatePercent: "10.00", taxCategoryName: "標準税率" }),
    ]);
    expect(m.unitName).toBe("");
    expect(m.taxRatePercent).toBeNull();
    expect(m.taxCategoryName).toBe("");
    // 空の単位は数えない。税率は値で比べる
    const same = mergeOf([source({ unitName: "" }), source({ unitName: "kg", taxRatePercent: "8" })]);
    expect(same.unitName).toBe("kg");
    expect(same.taxRatePercent).toBe("8.00");
  });

  it("どれかのメンバーが未確定ならマージ行も未確定", () => {
    expect(mergeOf([source({ amountUnconfirmed: true }), source()]).amountUnconfirmed).toBe(true);
  });

  it("納品日はメンバーが全部同じときだけ", () => {
    const same = [source({ deliveryDate: "2026-08-08" }), source({ deliveryDate: "2026-08-08" })];
    expect(mergeOf(same, {}, "payable").deliveryDate).toBe("2026-08-08");
    const differ = [source({ deliveryDate: "2026-08-08" }), source({ deliveryDate: "2026-08-09" })];
    expect(mergeOf(differ, {}, "payable").deliveryDate).toBeNull();
    const partly = [source({ deliveryDate: "2026-08-08" }), source({ deliveryDate: null })];
    expect(mergeOf(partly, {}, "payable").deliveryDate).toBeNull();
  });

  it("見つからないメンバーは外す。1 つでも見つかればマージ行、0 なら出ない", () => {
    const a = source({ quantity: "2.0000", amountExcludingTax: 300 });
    const ghost = source();
    const other = source({ name: "安納芋" });
    const one = applyMerges([a, other], [group([a, ghost])], NO_NAMES, "receivable");
    expect(one.map((l) => l.kind)).toEqual(["merge", "line"]);
    expect(one[0].quantity).toBe("2.0000");
    expect(one[0].unitPrice).toBe("150.0000");

    const none = applyMerges([other], [group([ghost, source()])], NO_NAMES, "receivable");
    expect(none).toEqual([other.line]);
  });

  it("日付 → 伝票番号（無いものは先）→ 元の順に並べ直す。マージ行は同じ日の通常の行より前、日付の無い行は末尾", () => {
    const early = source({ documentNumber: "S-202608-002", date: "2026-08-12", name: "早" });
    const m1 = source({ documentNumber: "S-202608-001", date: "2026-08-10" });
    const m2 = source({ documentNumber: "S-202608-003", date: "2026-08-12" });
    const noDate = source({ documentNumber: "S-202608-000", date: null, name: "日付なし" });
    const late = source({ documentNumber: "S-202608-004", date: "2026-08-20", name: "遅" });
    const lines = applyMerges([noDate, m1, early, m2, late], [group([m1, m2])], NO_NAMES, "receivable");
    expect(lines.map((l) => [l.kind, l.date, l.documentNumber])).toEqual([
      ["merge", "2026-08-12", null],
      ["line", "2026-08-12", "S-202608-002"],
      ["line", "2026-08-20", "S-202608-004"],
      ["line", null, "S-202608-000"],
    ]);
  });

  it("入力の行を変えない", () => {
    const sources = [source({ quantity: "10.0000" }), source({ quantity: "5.0000" })];
    const before = structuredClone(sources);
    mergeOf(sources);
    expect(sources).toEqual(before);
  });
});
