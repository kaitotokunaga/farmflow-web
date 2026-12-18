// 責務: 印刷内容調整のダイアログの行（マージしていない行・マージ行・内訳）と、その表示の文字。WinUI 版 SettlementPrintMergeEditor.Rebuild・BuildMergedRow・FillReadOnlyCells と同じ結果
import { formatDateSlash } from "@/core/date-only";
import { Decimal, formatN0 } from "@/core/decimal";
import { itemSpecLabel } from "@/core/list-query";
import { roundQuotient } from "@/core/money-rounding";
import type { DateOnly } from "@/core/primitives";
import { isNullOrWhiteSpace } from "@/core/strings";

import { layoutLinesOf, showsSpec, type LayoutLine } from "./print-layout";
import { formatQuantity } from "./print-text";
import { sortDocuments, type SourceDocument } from "./version-content";
import type { PrintLayout } from "./version-snapshot";

/** ダイアログの 1 明細。数量・金額は帳票の明細行と同じ値 */
export type EditorLine = LayoutLine & {
  documentNumber: string;
  supplierName: string | null;
  itemName: string;
  specName: string | null;
  quantity: string;
  unitName: string;
  amount: number;
};

/** 対象取引の伝票から。伝票は sortDocuments の順、明細は行番号の順。数量・金額は buildVersionContent の明細行と同じ値 */
export const editorLinesOf = (documents: readonly SourceDocument[]): EditorLine[] =>
  sortDocuments(documents).flatMap((d) => {
    const lines = [...d.lines].sort((a, b) => a.lineNo - b.lineNo);
    return layoutLinesOf([{ ...d, lines }]).map((l, i) => ({
      ...l,
      documentNumber: d.documentNumber,
      supplierName: lines[i].supplierName,
      itemName: lines[i].itemName,
      specName: lines[i].specName,
      quantity: lines[i].quantity ?? lines[i].grossQuantity ?? "0",
      unitName: lines[i].unitName,
      amount: lines[i].lineAmount ?? 0,
    }));
  });

type Group = PrintLayout["mergeGroups"][number];
type ReadCells = {
  documentNumber: string;
  date: string;
  supplier: string;
  name: string;
  quantity: string;
  unitPrice: string;
  amount: string;
};
export type EditorRow =
  | { kind: "line"; line: EditorLine; showSpec: boolean; cells: ReadCells }
  | {
      kind: "merge";
      group: Group;
      date: DateOnly | null;
      quantityText: string;
      unitPriceText: string;
      amountText: string;
      members: { line: EditorLine; cells: ReadCells }[];
    };

const key = (x: { documentId: string; lineId: string }) => `${x.documentId}|${x.lineId}`;

/** 単価 = 金額 ÷ 数量（整数円・四捨五入。数量 0 は 0）をカンマつきで */
const unitPriceText = (quantity: Decimal, amount: number) =>
  formatN0(Decimal.fromInt(quantity.isZero() ? 0 : roundQuotient(Decimal.fromInt(amount), quantity, "round_half_up")));

const cells = (l: EditorLine, showSpec: boolean): ReadCells => ({
  documentNumber: l.documentNumber,
  date: formatDateSlash(l.date),
  supplier: isNullOrWhiteSpace(l.supplierName) ? "—" : l.supplierName,
  name: itemSpecLabel(l.itemName, showSpec ? l.specName : null),
  quantity: formatQuantity(l.quantity) + l.unitName,
  unitPrice: unitPriceText(Decimal.parse(l.quantity), l.amount),
  amount: formatN0(Decimal.fromInt(l.amount)),
});

function mergeRow(group: Group, members: readonly EditorLine[]): EditorRow {
  const quantity = members.reduce((sum, l) => sum.add(Decimal.parse(l.quantity)), Decimal.ZERO);
  const amount = members.reduce((sum, l) => sum + l.amount, 0);
  const units = [...new Set(members.map((l) => l.unitName))];
  return {
    kind: "merge",
    group,
    date: group.displayDate ?? members.map((l) => l.date).reduce((a, b) => (a > b ? a : b)),
    quantityText: formatQuantity(quantity.toString()) + (units.length === 1 ? units[0] : ""),
    unitPriceText: unitPriceText(quantity, amount),
    amountText: formatN0(Decimal.fromInt(amount)),
    // 内訳はいつも規格つき
    members: members.map((line) => ({ line, cells: cells(line, true) })),
  };
}

/** lines の順（伝票の順 → 明細の順）。マージ行は表でいちばん上のメンバーの位置、内訳はグループのメンバーの順。明細が 1 件も無いグループは出さない */
export function editorRows(lines: readonly EditorLine[], layout: PrintLayout): EditorRow[] {
  const byKey = new Map(lines.map((l) => [key(l), l]));
  const groupOf = new Map<string, Group>();
  for (const g of layout.mergeGroups) for (const m of g.members) if (!groupOf.has(key(m))) groupOf.set(key(m), g);

  const done = new Set<Group>();
  const rows: EditorRow[] = [];
  for (const line of lines) {
    const group = groupOf.get(key(line));
    if (!group) {
      const showSpec = showsSpec(layout, line);
      rows.push({ kind: "line", line, showSpec, cells: cells(line, showSpec) });
    } else if (!done.has(group)) {
      done.add(group);
      const members = group.members.map((m) => byKey.get(key(m))).filter((l) => l !== undefined);
      rows.push(mergeRow(group, members));
    }
  }
  return rows;
}
