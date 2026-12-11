// 責務: 在庫画面の表示の文（数量行・付帯の増減・棚卸の摘要・内訳の名前・種別の名前）。純粋関数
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

const fmtQty = (q: Decimal) => q.formatMaxFraction(3);
/** WinUI 版の OrderBy(名前) と同じ並び（ja-JP の照合） */
const NAME_ORDER = new Intl.Collator("ja-JP");

/** `1250kg（パレット 12枚、箱 80個）`。付帯は名前の順、残が 0 のものは出さない */
export function quantityLine(quantity: Decimal, unitName: string, aux: readonly AuxAmount[]): string {
  const parts = aux
    .filter((a) => !a.quantity.isZero())
    .sort((a, b) => NAME_ORDER.compare(a.name, b.name))
    .map((a) => `${a.name} ${fmtQty(a.quantity)}${a.unitName}`);
  return `${fmtQty(quantity)}${unitName}${parts.length ? `（${parts.join("、")}）` : ""}`;
}

/** ログの増減。WinUI の `+0.#;-0.#;0` と単位（丸めて 0 になれば .NET と同じく符号なしの 0） */
export function quantityDelta(q: Decimal, unitName: string): string {
  const s = q.formatMaxFraction(1);
  return `${s !== "0" && q.sign() > 0 ? "+" : ""}${s}${unitName}`;
}

/** `パレット +20枚／箱 -4個`。無ければ `—` */
export function auxDeltaText(aux: readonly AuxAmount[]): string {
  if (aux.length === 0) return "—";
  return aux.map((a) => `${a.name} ${a.quantity.sign() > 0 ? "+" : ""}${fmtQty(a.quantity)}${a.unitName}`).join("／");
}

export function adjustmentSummary(reason: AdjustmentReason, before: Decimal, after: Decimal): string {
  return `${ADJUSTMENT_REASON_LABEL[reason]}（${formatN1(before)}→${formatN1(after)}）`;
}

/** 仕入・収穫・販売の摘要。重量清算で清算重量が空なら `{番号}（重量未確定）` */
export const documentSummary = (documentNumber: string, settledPending: boolean): string =>
  settledPending ? `${documentNumber}（重量未確定）` : documentNumber;

export function breakdownLabel(
  mode: InventoryMode,
  p: { partnerName: string | null; split: boolean; specName: string | null },
): string {
  const partner = p.partnerName ?? "仕入先なし";
  if (mode === "spec") return partner;
  if (!p.split) return p.specName ?? "";
  return p.specName ? `${partner}：${p.specName}` : partner;
}
