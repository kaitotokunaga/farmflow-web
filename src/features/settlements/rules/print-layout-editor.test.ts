import { describe, expect, it } from "vitest";

import { anchorOf, choicesFor, editorLinesOf, editorRows, lineKey, type EditorLine } from "./print-layout-editor";
import type { SourceDocument, SourceLine } from "./version-content";
import type { PrintLayout } from "./version-snapshot";

let seq = 0;
const newId = () => `00000000-0000-4000-8000-${String(++seq).padStart(12, "0")}`;
const ITEM = newId();

const lineOf = (over: Partial<EditorLine> = {}): EditorLine => ({
  documentId: newId(),
  lineId: newId(),
  itemId: ITEM,
  specId: newId(),
  sourcePartnerId: null,
  unitPriceTaxMode: "exclusive",
  date: "2026-08-05",
  usesSpecs: true,
  defaultShowSpec: true,
  documentNumber: "S-001",
  supplierName: "山田農園",
  itemName: "紅はるか",
  specName: "2L",
  quantity: "10.0000",
  unitName: "kg",
  amount: 1500,
  ...over,
});
const memberOf = (l: EditorLine) => ({
  documentId: l.documentId,
  lineId: l.lineId,
  specId: l.specId,
  sourcePartnerId: l.sourcePartnerId,
});
const groupOf = (ls: readonly EditorLine[], over: Partial<PrintLayout["mergeGroups"][number]> = {}) => ({
  id: newId(),
  sortOrder: 0,
  displayDate: null,
  displayItemId: ITEM,
  displayPartnerId: null,
  memo: null,
  showSpec: true,
  members: ls.map(memberOf),
  ...over,
});

describe("editorRows", () => {
  it("マージしていない行の文字: 日付 yyyy/MM/dd・仕入先の空は —・規格表示・数量 0.###・単価と金額はカンマつき", () => {
    const a = lineOf({ date: "2026-08-05", quantity: "1.5000", amount: 1851, supplierName: null });
    const b = lineOf({ quantity: "1234.5678", unitName: "個", amount: 1524000, supplierName: "  " });
    const layout: PrintLayout = {
      mergeGroups: [],
      lineSpecs: [{ documentId: b.documentId, lineId: b.lineId, showSpec: false }],
    };
    const rows = editorRows([a, b], layout);
    expect(rows).toEqual([
      {
        kind: "line",
        line: a,
        showSpec: true,
        cells: {
          documentNumber: "S-001",
          date: "2026/08/05",
          supplier: "—",
          name: "紅はるか：2L",
          quantity: "1.5kg",
          // 1851 ÷ 1.5 = 1234
          unitPrice: "1,234",
          amount: "1,851",
        },
      },
      {
        kind: "line",
        line: b,
        showSpec: false,
        cells: {
          documentNumber: "S-001",
          date: "2026/08/05",
          supplier: "—",
          name: "紅はるか",
          quantity: "1234.568個",
          // 1524000 ÷ 1234.5678 = 1234.4401… → 1,234
          unitPrice: "1,234",
          amount: "1,524,000",
        },
      },
    ]);
  });

  it("数量 0 の単価は 0、単価は四捨五入（0.5 は上へ）", () => {
    const zero = lineOf({ quantity: "0.0000", amount: 0 });
    const half = lineOf({ quantity: "2.0000", amount: 3 });
    const [z, h] = editorRows([zero, half], { mergeGroups: [], lineSpecs: [] });
    expect(z.kind === "line" && z.cells.unitPrice).toBe("0");
    expect(h.kind === "line" && h.cells.unitPrice).toBe("2");
  });

  it("マージ行は表でいちばん上のメンバーの位置に 1 行。内訳はグループの順で規格つき。合計・単価・日付", () => {
    const a = lineOf({ date: "2026-08-01" });
    const b = lineOf({ date: "2026-08-02", quantity: "10.0000", amount: 1500, specName: "L" });
    const c = lineOf({ date: "2026-08-03" });
    const d = lineOf({ date: "2026-08-04", quantity: "5.0000", amount: 1000 });
    // グループの 1 件目は d（表では b のほうが上）
    const g = groupOf([d, b], { showSpec: false });
    const layout: PrintLayout = {
      mergeGroups: [g],
      // マージ済みの行の上書きは内訳に効かない
      lineSpecs: [{ documentId: b.documentId, lineId: b.lineId, showSpec: false }],
    };
    const rows = editorRows([a, b, c, d], layout);
    expect(rows.map((r) => (r.kind === "line" ? r.line.lineId : `merge:${r.group.id}`))).toEqual([
      a.lineId,
      `merge:${g.id}`,
      c.lineId,
    ]);
    const merge = rows[1];
    if (merge.kind !== "merge") throw new Error("merge row expected");
    expect(merge).toMatchObject({
      group: g,
      date: "2026-08-04",
      quantityText: "15kg",
      // 2500 ÷ 15 = 166.67 → 167
      unitPriceText: "167",
      amountText: "2,500",
    });
    expect(merge.members.map((m) => m.line)).toEqual([d, b]);
    expect(merge.members.map((m) => m.cells.name)).toEqual(["紅はるか：2L", "紅はるか：L"]);
  });

  it("マージ行の日付は表示日付が優先。単位が違えば数量は数だけ。明細に無いメンバーは飛ばし、1 件も無ければ出さない", () => {
    const a = lineOf({ quantity: "1.2500", unitName: "kg", amount: 1000 });
    const b = lineOf({ quantity: "2.0000", unitName: "箱", amount: 2000 });
    const g = groupOf([a, lineOf(), b], { displayDate: "2026-09-30" });
    const ghost = groupOf([lineOf(), lineOf()]);
    const rows = editorRows([a, b], { mergeGroups: [g, ghost], lineSpecs: [] });
    expect(rows).toHaveLength(1);
    const merge = rows[0];
    if (merge.kind !== "merge") throw new Error("merge row expected");
    expect(merge).toMatchObject({
      date: "2026-09-30",
      quantityText: "3.25",
      unitPriceText: "923",
      amountText: "3,000",
    });
    expect(merge.members.map((m) => m.line)).toEqual([a, b]);
  });

  it("明細が消えてメンバーが 1 件しか見つからなくても、マージ行 + 内訳 1 行で出す（WinUI と同じ）", () => {
    const a = lineOf({ quantity: "3.0000", amount: 900 });
    const g = groupOf([a, lineOf({ documentId: a.documentId })]);
    const rows = editorRows([a], { mergeGroups: [g], lineSpecs: [] });
    expect(rows).toHaveLength(1);
    const merge = rows[0];
    if (merge.kind !== "merge") throw new Error("merge row expected");
    expect(merge).toMatchObject({ group: g, quantityText: "3kg", unitPriceText: "300", amountText: "900" });
    expect(merge.members.map((m) => m.line)).toEqual([a]);
  });
});

describe("editorLinesOf", () => {
  it("伝票は日付 → 番号の順、明細は行番号の順。数量は清算重量 → 総重量 → 0、金額は空なら 0（帳票の明細行と同じ値）", () => {
    const src = (lineId: string, lineNo: number, over: Partial<SourceLine> = {}) =>
      ({
        lineId,
        lineNo,
        itemId: "i",
        specId: "s",
        sourcePartnerId: "p",
        itemName: "紅はるか",
        specName: "2L",
        usesSpecs: true,
        printSpecOnDocuments: true,
        supplierName: "山田農園",
        quantity: "2.0000",
        grossQuantity: null,
        unitName: "kg",
        lineAmount: 2000,
        unitPriceTaxMode: "exclusive",
        ...over,
      }) as SourceLine;
    const docs = [
      { id: "d2", documentNumber: "S-002", date: "2093-01-10", lines: [src("c", 1)] },
      {
        id: "d1",
        documentNumber: "S-001",
        date: "2093-01-09",
        lines: [src("b", 2, { quantity: null, grossQuantity: "3.0000", lineAmount: null }), src("a", 1)],
      },
    ] as SourceDocument[];
    const ls = editorLinesOf(docs);
    expect(ls.map((l) => l.lineId)).toEqual(["a", "b", "c"]);
    expect(ls[0]).toEqual({
      documentId: "d1",
      lineId: "a",
      itemId: "i",
      specId: "s",
      sourcePartnerId: "p",
      unitPriceTaxMode: "exclusive",
      date: "2093-01-09",
      usesSpecs: true,
      defaultShowSpec: true,
      documentNumber: "S-001",
      supplierName: "山田農園",
      itemName: "紅はるか",
      specName: "2L",
      quantity: "2.0000",
      unitName: "kg",
      amount: 2000,
    });
    expect([ls[1].quantity, ls[1].amount]).toEqual(["3.0000", 0]);
  });
});

describe("規格を使わない区分の明細（帳票と同じ）", () => {
  it("上書きが入でも名前に規格を付けない。内訳はいつも規格つき（WinUI と同じ）", () => {
    const a = lineOf({ usesSpecs: false, defaultShowSpec: false });
    const b = lineOf({ usesSpecs: false, defaultShowSpec: false });
    const on: PrintLayout = {
      mergeGroups: [],
      lineSpecs: [{ documentId: a.documentId, lineId: a.lineId, showSpec: true }],
    };
    const [row] = editorRows([a], on);
    if (row.kind !== "line") throw new Error("line row expected");
    expect(row.cells.name).toBe("紅はるか");
    const [merge] = editorRows([a, b], { mergeGroups: [groupOf([a, b])], lineSpecs: [] });
    if (merge.kind !== "merge") throw new Error("merge row expected");
    expect(merge.members.map((m) => m.cells.name)).toEqual(["紅はるか：2L", "紅はるか：2L"]);
  });
});

describe("anchorOf", () => {
  it("チェックのある行のうち表でいちばん上。無ければ null", () => {
    const [a, b, c] = [lineOf(), lineOf(), lineOf()];
    expect(anchorOf([a, b, c], new Set())).toBeNull();
    expect(anchorOf([a, b, c], new Set([lineKey(c), lineKey(b)]))).toBe(b);
  });
});

describe("choicesFor", () => {
  const base = { id: "i1", name: "紅はるか", extra: false };
  const suspended = { id: "i9", name: "休止品目", extra: true };
  const all = [suspended, base];
  it("今の値が基本の一覧にあれば基本の一覧だけ（保存済みで足した休止品目は他の行に出ない）", () => {
    expect(choicesFor(all, "i1", null)).toEqual([base]);
  });
  it("今の値が保存済みで足した休止品目なら、その行にだけ先頭に足す", () => {
    expect(choicesFor(all, "i9", "明細の名前")).toEqual([suspended, base]);
  });
  it("新しいグループの値が一覧に無ければ明細の名前で足す。null は足さない", () => {
    expect(choicesFor(all, "i5", "新しい品目")).toEqual([{ id: "i5", name: "新しい品目", extra: true }, base]);
    expect(choicesFor(all, null, null)).toEqual([base]);
  });
});
