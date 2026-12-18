// 責務: 版の明細行に印刷調整のマージを当てて、メンバーの行を 1 行にまとめ、帳票の並びに並べ直す（印刷 A 設計 §4.3）。
//       WinUI 版 SettlementPrintAssembler.BuildPrintLines・ToMergeLine・SettlementPrintMergeService.MergedItemText と同じ結果。内訳（nested）は作らない
import { Decimal } from "@/core/decimal";
import { roundQuotient } from "@/core/money-rounding";
import { isNullOrWhiteSpace } from "@/core/strings";

import type { Side } from "./settlement-close";
import type { PrintLayout, PrintLine } from "./version-snapshot";

/** マージ前の明細行と、マージ行を組むための元の値 */
export type MergeSource = {
  documentId: string;
  lineId: string;
  itemName: string;
  /** 画面に出す規格だけ（null は出さない） */
  specName: string | null;
  supplierName: string | null;
  line: PrintLine;
};

/** 表示品目・表示仕入先の id → 名前（空白だけの名前は載せない） */
export type DisplayNames = { items: ReadonlyMap<string, string>; partners: ReadonlyMap<string, string> };

type Group = PrintLayout["mergeGroups"][number];

const SCALE4 = Decimal.parse("0.0000");
const blank = isNullOrWhiteSpace;
const distinct = <T>(xs: readonly T[]) => [...new Set(xs)];

function mergedName(itemName: string | undefined, specNames: readonly (string | null)[], showSpec: boolean) {
  const item = blank(itemName) ? null : itemName!;
  const specs = showSpec ? distinct(specNames.map((s) => (blank(s) ? null : s))) : [];
  if (specs.every((s) => s === null)) return item ?? "—";
  return specs.map((s) => (s === null ? (item ?? "—") : item === null ? s : `${item}：${s}`)).join("、");
}

function mergeLine(group: Group, members: readonly MergeSource[], names: DisplayNames, side: Side): PrintLine {
  const lines = members.map((m) => m.line);
  const quantity = lines.reduce((sum, l) => sum.add(Decimal.parse(l.quantity)), SCALE4);
  const amount = lines.reduce((sum, l) => sum + l.amountExcludingTax, 0);
  const unitPrice = quantity.isZero() ? 0 : roundQuotient(Decimal.fromInt(amount), quantity, "round_half_up");
  const dates = lines.map((l) => l.date).filter((d) => d !== null);
  const deliveryDates = distinct(lines.map((l) => l.deliveryDate));
  const units = distinct(lines.map((l) => l.unitName).filter((u) => !blank(u)));
  // 税率は値で比べ、最初の書式を残す（C# の Distinct）
  const rates = new Map<string, string | null>();
  for (const l of lines) {
    const key = l.taxRatePercent === null ? "" : Decimal.parse(l.taxRatePercent).toKey();
    if (!rates.has(key)) rates.set(key, l.taxRatePercent);
  }
  const taxNames = distinct(lines.map((l) => l.taxCategoryName));
  const itemName =
    (group.displayItemId ? names.items.get(group.displayItemId) : undefined) ??
    members.map((m) => m.itemName).find((n) => !blank(n));
  const supplier =
    (group.displayPartnerId ? names.partners.get(group.displayPartnerId) : undefined) ?? members[0].supplierName;
  return {
    kind: "merge",
    documentNumber: null,
    date: group.displayDate ?? (dates.length > 0 ? dates.reduce((a, b) => (a > b ? a : b)) : null),
    deliveryDate: deliveryDates.length === 1 ? deliveryDates[0] : null,
    name: mergedName(
      itemName,
      members.map((m) => m.specName),
      group.showSpec,
    ),
    supplierName: side === "receivable" ? supplier : null,
    signLabel: null,
    quantity: quantity.toString(),
    unitName: units.length === 1 ? units[0] : "",
    unitPrice: Decimal.fromInt(unitPrice).add(SCALE4).toString(),
    unitPriceTaxMode: lines[0].unitPriceTaxMode,
    amountExcludingTax: amount,
    contribution: amount,
    taxRatePercent: rates.size === 1 ? [...rates.values()][0] : null,
    taxCategoryName: taxNames.length === 1 ? taxNames[0] : "",
    taxAmount: 0,
    memo: group.memo,
    auxiliaries: [],
    amountUnconfirmed: lines.some((l) => l.amountUnconfirmed),
  };
}

/**
 * 各グループのメンバーの行を、最初に見つかったメンバーの位置の 1 行にまとめる（見つからないメンバーは外し、0 ならグループを出さない）。
 * 並びは 日付（無いものは末尾）→ 伝票番号（無いものは先）→ 元の順
 */
export function applyMerges(
  sources: readonly MergeSource[],
  groups: PrintLayout["mergeGroups"],
  names: DisplayNames,
  side: Side,
): PrintLine[] {
  const groupOf = (s: MergeSource) =>
    groups.find((g) => g.members.some((m) => m.documentId === s.documentId && m.lineId === s.lineId));
  const done = new Set<Group>();
  const lines: PrintLine[] = [];
  for (const source of sources) {
    const group = groupOf(source);
    if (!group) {
      lines.push(source.line);
    } else if (!done.has(group)) {
      done.add(group);
      // メンバーの並びはグループの並び（先頭のメンバーが単価税区分・仕入先を決める）
      const members = group.members
        .map((m) => sources.find((s) => s.documentId === m.documentId && s.lineId === m.lineId))
        .filter((s) => s !== undefined);
      lines.push(mergeLine(group, members, names, side));
    }
  }

  const MAX = "9999-12-31";
  const ordinal = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
  return lines
    .map((line, index) => ({ line, index }))
    .sort(
      (x, y) =>
        ordinal(x.line.date ?? MAX, y.line.date ?? MAX) ||
        ordinal(x.line.documentNumber ?? "", y.line.documentNumber ?? "") ||
        x.index - y.index,
    )
    .map((x) => x.line);
}
