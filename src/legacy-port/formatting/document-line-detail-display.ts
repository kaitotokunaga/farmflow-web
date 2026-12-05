// 責務: 仕入・販売・収穫一覧の明細サマリ（数量・重量・付帯はキャプション）。WinUI 版 DocumentLineDetailDisplay（FarmFlow.Domain/Formatting/DocumentLineDetailDisplay.cs）
import type { LineAuxiliaryQuantity, PurchaseLine } from "../entities/documents";
import { Decimal } from "@/core/decimal";
import { isNullOrWhiteSpace } from "@/core/strings";

/** 一覧詳細の 1 明細。1 行目は品目、2 行目は数量キャプション。 */
export type DocumentLineDetailPart = { title: string; caption: string };

const formatQty = (q: Decimal): string => q.formatMaxFraction(3);

const formatJoined = (p: DocumentLineDetailPart): string =>
  isNullOrWhiteSpace(p.caption) ? p.title : `${p.title}\n${p.caption}`;

/** C# の Join(IEnumerable<DocumentLineDetailPart>)。 */
export const joinParts = (parts: Iterable<DocumentLineDetailPart>): string =>
  [...parts]
    .filter((p) => !isNullOrWhiteSpace(p.title) || !isNullOrWhiteSpace(p.caption))
    .map(formatJoined)
    .join("\n");

/** C# の Join(IEnumerable<string>)。 */
export const joinLines = (lines: Iterable<string>): string =>
  [...lines].filter((s) => !isNullOrWhiteSpace(s)).join("\n");

export function formatAuxiliaryCaption(auxiliaries: Iterable<LineAuxiliaryQuantity> | null | undefined): string {
  return [...(auxiliaries ?? [])]
    .filter((a) => !a.quantity.isZero())
    .map((a) => `${a.nameSnapshot} ${formatQty(a.quantity)}${a.unitNameSnapshot}`)
    .join("、");
}

export function formatAuxiliaryParentheses(auxiliaries: Iterable<LineAuxiliaryQuantity> | null | undefined): string {
  const text = formatAuxiliaryCaption(auxiliaries);
  return text === "" ? "" : `（${text}）`;
}

export const formatQuantityWithAuxiliary = (
  quantity: Decimal,
  unitSymbol: string,
  auxiliaries: Iterable<LineAuxiliaryQuantity> | null = null,
): string => `${formatQty(quantity)}${unitSymbol}${formatAuxiliaryParentheses(auxiliaries)}`;

/** C# の FormatPurchaseLine の 2 つ（数量版・PurchaseLine 版）。 */
export function formatPurchaseLine(
  itemLabel: string,
  quantity: Decimal,
  unitSymbol: string,
  auxiliaries?: Iterable<LineAuxiliaryQuantity> | null,
): DocumentLineDetailPart;
export function formatPurchaseLine(
  itemLabel: string,
  line: PurchaseLine,
  unitSymbol: string,
  includeGrossAndSettlement: boolean,
): DocumentLineDetailPart;
export function formatPurchaseLine(
  itemLabel: string,
  second: Decimal | PurchaseLine,
  unitSymbol: string,
  fourth: Iterable<LineAuxiliaryQuantity> | boolean | null = null,
): DocumentLineDetailPart {
  if (second instanceof Decimal) {
    return {
      title: itemLabel,
      caption: formatQuantityWithAuxiliary(second, unitSymbol, fourth as Iterable<LineAuxiliaryQuantity> | null),
    };
  }
  const line = second as PurchaseLine;
  if (fourth !== true) {
    return { title: itemLabel, caption: formatQuantityWithAuxiliary(line.quantity, unitSymbol, line.auxiliaries) };
  }
  const gross = `${formatQty(line.grossQuantity ?? Decimal.ZERO)}${unitSymbol}`;
  const settlement = line.quantity.isZero() ? "未確定" : `${formatQty(line.quantity)}${unitSymbol}`;
  return {
    title: itemLabel,
    caption: `総重量 ${gross}／清算重量 ${settlement}${formatAuxiliaryParentheses(line.auxiliaries)}`,
  };
}

export const formatSalesLine = (
  partyName: string | null | undefined,
  itemLabel: string,
  quantity: Decimal,
  unitSymbol: string,
  auxiliaries: Iterable<LineAuxiliaryQuantity> | null = null,
): DocumentLineDetailPart => ({
  title: `${isNullOrWhiteSpace(partyName) ? "-" : partyName} ${itemLabel}`,
  caption: formatQuantityWithAuxiliary(quantity, unitSymbol, auxiliaries),
});

export const formatHarvestLine = (
  categoryName: string | null | undefined,
  itemLabel: string,
  quantity: Decimal,
  unitSymbol: string,
  auxiliaries: Iterable<LineAuxiliaryQuantity> | null = null,
): DocumentLineDetailPart => ({
  title: `${isNullOrWhiteSpace(categoryName) ? "-" : categoryName} ${itemLabel}`,
  caption: formatQuantityWithAuxiliary(quantity, unitSymbol, auxiliaries),
});

export const formatPurchaseLines = (
  lines: Iterable<{ itemLabel: string; quantity: Decimal; unitSymbol: string }>,
): string => joinParts([...lines].map((l) => formatPurchaseLine(l.itemLabel, l.quantity, l.unitSymbol)));

export const formatSalesLines = (
  lines: Iterable<{ supplierName: string | null; itemLabel: string; quantity: Decimal; unitSymbol: string }>,
): string => joinParts([...lines].map((l) => formatSalesLine(l.supplierName, l.itemLabel, l.quantity, l.unitSymbol)));
