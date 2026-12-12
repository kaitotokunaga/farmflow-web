// 責務: 在庫画面の表示の文（数量行・付帯の残と増減・棚卸の摘要・カードの題・内訳の名前・種別の名前・伝票へのリンク）。純粋関数
import { formatN1, type Decimal } from "@/core/decimal";
import type { InventoryMode } from "./inventory-query";

export type MovementKind = "purchase" | "harvest" | "sales" | "stocktake";
export type AdjustmentReason = "stocktake" | "discard" | "weight_change" | "other";

export const MOVEMENT_KIND_LABEL: Record<MovementKind, string> = {
  purchase: "仕入",
  harvest: "収穫",
  sales: "販売",
  stocktake: "棚卸",
};

export const ADJUSTMENT_REASON_LABEL: Record<AdjustmentReason, string> = {
  stocktake: "棚卸",
  discard: "破棄",
  weight_change: "重量変化",
  other: "その他",
};

export const EXCLUDED_LABEL: Record<"fixed" | "unallocated", string> = {
  fixed: "確定済み",
  unallocated: "紐づけなし",
};

export type AuxAmount = { name: string; unitName: string; quantity: Decimal };

/** 付帯の数量は 0.###（WinUI AuxiliaryQuantitySummary）。本体は N1 */
const fmtAux = (q: Decimal) => q.formatMaxFraction(3);
/** WinUI 版の OrderBy(名前) と同じ並び（ja-JP の照合） */
export const NAME_ORDER = new Intl.Collator("ja-JP");

/** `パレット 12枚、箱 80個`。名前の順、残が 0 のものは出さない */
function auxSummary(aux: readonly AuxAmount[]): string {
  return aux
    .filter((a) => !a.quantity.isZero())
    .sort((a, b) => NAME_ORDER.compare(a.name, b.name))
    .map((a) => `${a.name} ${fmtAux(a.quantity)}${a.unitName}`)
    .join("、");
}

/** `1,250.0kg（パレット 12枚、箱 80個）` */
export function quantityLine(quantity: Decimal, unitName: string, aux: readonly AuxAmount[]): string {
  const parts = auxSummary(aux);
  return `${formatN1(quantity)}${unitName}${parts ? `（${parts}）` : ""}`;
}

/** 棚卸の確認の `10.0kg（箱 80個、パレット 0枚）`。付帯は欄の順のまま、0 も出す（WinUI LineAuxiliaryQuantityHelper.FormatQuantityWithAuxiliary） */
export function stocktakeQuantityLine(quantity: Decimal, unitName: string, aux: readonly AuxAmount[]): string {
  const parts = aux.map((a) => `${a.name} ${fmtAux(a.quantity)}${a.unitName}`).join("、");
  return `${formatN1(quantity)}${unitName}${parts ? `（${parts}）` : ""}`;
}

/** ログの上の `付帯残: パレット 16枚、…`。無ければ空 */
export function auxRemainLine(aux: readonly AuxAmount[]): string {
  const parts = auxSummary(aux);
  return parts ? `付帯残: ${parts}` : "";
}

/** .NET の `+0.#;-0.#;0` 型（丸めて 0 になれば符号なしの 0） */
function signed(q: Decimal, digits: number): string {
  const s = q.formatMaxFraction(digits);
  return `${s !== "0" && q.sign() > 0 ? "+" : ""}${s}`;
}

/** ログの増減。WinUI の `+0.#;-0.#;0` と単位 */
export const quantityDelta = (q: Decimal, unitName: string): string => `${signed(q, 1)}${unitName}`;

/** `パレット +20枚／箱 -4個`（WinUI `+0.###;-0.###;0`）。無ければ `—` */
export function auxDeltaText(aux: readonly AuxAmount[]): string {
  if (aux.length === 0) return "—";
  return aux.map((a) => `${a.name} ${signed(a.quantity, 3)}${a.unitName}`).join("／");
}

export function adjustmentSummary(reason: AdjustmentReason, before: Decimal, after: Decimal): string {
  return `${ADJUSTMENT_REASON_LABEL[reason]}（${formatN1(before)}→${formatN1(after)}）`;
}

/** 仕入・収穫・販売の摘要。重量清算で清算重量が空なら `{番号}（重量未確定）` */
export const documentSummary = (documentNumber: string, settledPending: boolean): string =>
  settledPending ? `${documentNumber}（重量未確定）` : documentNumber;

/** 品目×規格のカードの題（WinUI ItemInventoryCard.DisplayTitle）。裏の規格は null */
export const cardTitle = (itemName: string, specName: string | null): string =>
  specName ? `${itemName}　${specName}` : itemName;

/** 内訳のラベル（WinUI ItemSpecDisplay.FormatPartnerAndSpec など）。裏の規格は specName を null で渡す */
export function breakdownLabel(
  mode: InventoryMode,
  p: { partnerName: string | null; split: boolean; specName: string | null },
): string {
  const partner = p.partnerName || "（仕入先なし）";
  if (mode === "spec") return partner;
  if (!p.split) return p.specName || "—";
  return p.specName ? `${partner}：${p.specName}` : partner;
}

/** ログの摘要から開く伝票。仕入は区分つき、棚卸はなし */
export function documentHref(d: { kind: MovementKind; documentId: string | null; categoryId: string }): string | null {
  if (!d.documentId) return null;
  if (d.kind === "purchase") return `/purchases/${d.categoryId}/${d.documentId}`;
  if (d.kind === "harvest") return `/harvests/${d.documentId}`;
  if (d.kind === "sales") return `/sales/${d.documentId}`;
  return null;
}
