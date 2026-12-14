// 責務: 請求書／支払明細書の交付ステータスの遷移と、締めたあとの交付ステータス、印字の中身が変わったかの判定。WinUI 版 DeliveryStatusRules と同じ結果
import { Decimal } from "@/core/decimal";
import type { DateOnly } from "@/core/primitives";

import type { CloseResult } from "./settlement-close";
import type { AdjustmentLine } from "./settlement-input";
import { printLayout, type PrintLayout } from "./version-snapshot";

export type DeliveryStatus = "undelivered" | "delivered" | "needs_redelivery";

export const DELIVERY_LABEL: Record<DeliveryStatus, string> = {
  undelivered: "未交付",
  delivered: "交付済",
  needs_redelivery: "再交付必要",
};

const NEXT: Record<DeliveryStatus, readonly DeliveryStatus[]> = {
  undelivered: ["delivered"],
  delivered: ["undelivered", "needs_redelivery"],
  needs_redelivery: ["delivered"],
};

export const canTransition = (from: DeliveryStatus, to: DeliveryStatus): boolean =>
  from === to || NEXT[from].includes(to);

/**
 * 締めたあとの交付ステータス。未確定のまま充当がある（resetsDelivery）なら未交付に戻す。
 * そうでなく交付済で、伝票から締め直した・印字の中身が変わったなら再交付必要。
 */
export function deliveryAfterClose(
  current: DeliveryStatus,
  e: { reclosedByDocument: boolean; printChanged: boolean; resetsDelivery: boolean },
): DeliveryStatus {
  if (e.resetsDelivery) return "undelivered";
  if (current === "delivered" && (e.reclosedByDocument || e.printChanged)) return "needs_redelivery";
  return current;
}

/** 印字に出る中身。内部メモ・充当などの状態は入れない */
export type PrintContent = {
  name: string;
  issueDate: DateOnly;
  transferDueDate: DateOnly | null;
  memo: string | null;
  sealChoice: "round" | "square" | "none";
  partnerId: string;
  documentIds: string[];
  amounts: Omit<CloseResult["amounts"], "amountUnconfirmed">;
  adjustments: AdjustmentLine[];
  printLayout: PrintLayout;
};

const sameAdjustment = (a: AdjustmentLine, b: AdjustmentLine): boolean =>
  a.specId === b.specId &&
  a.name === b.name &&
  Decimal.parse(a.quantity).eq(Decimal.parse(b.quantity)) &&
  a.unitName === b.unitName &&
  Decimal.parse(a.unitPrice).eq(Decimal.parse(b.unitPrice)) &&
  a.unitPriceTaxMode === b.unitPriceTaxMode &&
  a.sign === b.sign &&
  a.amount === b.amount &&
  a.taxCategoryId === b.taxCategoryId &&
  a.memo === b.memo;

/** 前が無ければ false。対象取引は集合で、調整行は並びと中身で（保存で行を入れ直すので id は見ない） */
export function printContentChanged(before: PrintContent | null, after: PrintContent): boolean {
  if (before === null) return false;
  const ids = new Set(before.documentIds);
  const amountKeys = Object.keys(after.amounts) as (keyof PrintContent["amounts"])[];
  return !(
    before.name === after.name &&
    before.issueDate === after.issueDate &&
    before.transferDueDate === after.transferDueDate &&
    before.memo === after.memo &&
    before.sealChoice === after.sealChoice &&
    before.partnerId === after.partnerId &&
    ids.size === new Set(after.documentIds).size &&
    after.documentIds.every((id) => ids.has(id)) &&
    amountKeys.every((k) => before.amounts[k] === after.amounts[k]) &&
    before.adjustments.length === after.adjustments.length &&
    before.adjustments.every((a, i) => sameAdjustment(a, after.adjustments[i])) &&
    sameLayout(before.printLayout, after.printLayout)
  );
}

// jsonb から読んだ値はキーの並びが変わるので、zod で形の順にそろえてから比べる
const sameLayout = (a: PrintLayout, b: PrintLayout): boolean =>
  JSON.stringify(printLayout.parse(a)) === JSON.stringify(printLayout.parse(b));
