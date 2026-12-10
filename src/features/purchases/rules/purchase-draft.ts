// 責務: 仕入の下書き（クイック仕入）の規則。入力の検証、仕入として保存できるか、クイックの値から明細の数量へ、最近使った順
import { z } from "zod";

import { Id, requiredId } from "@/core/id";
import type { DateOnly } from "@/core/primitives";

import type { PricingMode } from "./purchase-amounts";
import { DecimalText } from "@/core/decimal-text";

export const CATEGORY_REQUIRED = "区分を選んでください。";
export const DRAFT_COMPLETED_MESSAGE = "この下書きはもう仕上げられています。";

/** 下書きの保存。必須は区分だけ。数量・単価は伝票 1 と同じ十進数の検査（空は null） */
export const SavePurchaseDraftInput = z.object({
  id: Id.nullable(),
  categoryId: requiredId(CATEGORY_REQUIRED),
  purchaseDate: z.iso.date().nullable(),
  partnerId: Id.nullable(),
  itemId: Id.nullable(),
  specId: Id.nullable(),
  grossQuantity: DecimalText,
  quantity: DecimalText,
  unitPrice: DecimalText,
  memo: z.string().nullable(),
  auxiliaries: z.array(z.object({ typeId: Id, quantity: DecimalText })),
});
export type SavePurchaseDraftInput = z.infer<typeof SavePurchaseDraftInput>;

/** クイック仕入の画面の値（入力欄の文字のまま） */
export type QuickValues = {
  categoryId: string | null;
  purchaseDate: DateOnly | null;
  partnerId: string | null;
  specId: string | null;
  grossQuantity: string;
  quantity: string;
  unitPrice: string;
  memo: string;
  auxiliaries: Record<string, string>;
};

const parsed = (text: string) => {
  const r = DecimalText.safeParse(text);
  return r.success ? { ok: true as const, value: r.data } : { ok: false as const };
};
const nonZero = (text: string) => {
  const r = parsed(text);
  return r.ok && r.value !== null && !r.value.isZero();
};

/** 伝票 1 の SavePurchaseInput が通る値がそろったか（仕入日・仕入先・規格・数量、重量清算は総重量。単価は空なら 0） */
export function canSaveAsPurchase(v: QuickValues, category: { pricingMode: PricingMode } | null): boolean {
  if (!category || !v.categoryId || !v.purchaseDate || !v.partnerId || !v.specId) return false;
  if (!parsed(v.unitPrice).ok) return false;
  if (!Object.values(v.auxiliaries).every((q) => parsed(q).ok)) return false;
  return category.pricingMode === "standard" ? nonZero(v.quantity) : nonZero(v.grossQuantity);
}

/** クイックの値を明細の数量に。標準は入庫 = 数量、重量清算は入庫重量 = 総重量で清算重量は未確定。単価の空は 0 */
export function quickToPurchaseLine(
  v: QuickValues,
  category: { pricingMode: PricingMode },
): { grossQuantity: string | null; inboundQuantity: string; quantity: string | null; unitPrice: string } {
  const unitPrice = v.unitPrice.trim() || "0";
  if (category.pricingMode === "standard") {
    const quantity = v.quantity.trim();
    return { grossQuantity: null, inboundQuantity: quantity, quantity, unitPrice };
  }
  const gross = v.grossQuantity.trim();
  return { grossQuantity: gross, inboundQuantity: gross, quantity: null, unitPrice };
}

/** recentIds の順に並ぶものを先に、残りは元の順 */
export function orderByRecent<T extends { id: string }>(items: readonly T[], recentIds: readonly string[]): T[] {
  const rank = new Map(recentIds.map((id, i) => [id, i]));
  const recent = items.filter((x) => rank.has(x.id)).sort((a, b) => rank.get(a.id)! - rank.get(b.id)!);
  return [...recent, ...items.filter((x) => !rank.has(x.id))];
}

const reselect = (what: string) => `停止された${what}です。選び直してください。`;

/**
 * 下書きの値のうち、今は選べない（停止された）ものを空にし、選び直しの文言を返す（F-030 仮決定 B。仕上げは今選べる値だけ）。
 * 品目だけの下書きは、その品目に規格（裏でない）が今もあれば選べる
 */
export function dropUnselectable<
  V extends {
    partnerId: string | null;
    itemId: string | null;
    specId: string | null;
    auxiliaries: Record<string, string>;
  },
>(
  v: V,
  form: {
    partners: { id: string }[];
    specs: { id: string; itemId: string; specName: string | null }[];
    auxiliaryTypes: { id: string }[];
  },
): V & { messages: string[] } {
  const messages: string[] = [];
  let { partnerId, itemId, specId } = v;
  if (partnerId !== null && !form.partners.some((p) => p.id === partnerId)) {
    partnerId = null;
    messages.push(reselect("仕入先"));
  }
  const itemListed = form.specs.some((s) => s.itemId === itemId && s.specName !== null);
  if (specId !== null && !form.specs.some((s) => s.id === specId)) {
    specId = null;
    if (!itemListed) itemId = null;
    messages.push(reselect(itemListed ? "規格" : "品目"));
  } else if (specId === null && itemId !== null && !itemListed) {
    itemId = null;
    messages.push(reselect("品目"));
  }
  const types = new Set(form.auxiliaryTypes.map((t) => t.id));
  const auxiliaries = Object.fromEntries(Object.entries(v.auxiliaries).filter(([id]) => types.has(id)));
  if (Object.keys(auxiliaries).length < Object.keys(v.auxiliaries).length)
    messages.push("停止された付帯数量の種類があります。入れ直してください。");
  return { ...v, partnerId, itemId, specId, auxiliaries, messages };
}

export const DRAFT_CATEGORY_SUSPENDED_MESSAGE =
  "この下書きの区分は停止されています。削除するか、区分を戻してください。";

/** 下書きを開けるか。無い・仕上げ済みは completed、区分が仕入の入口に無い（停止など）は suspended（F-030 の広げ） */
export function draftOpenState(
  draft: { categoryId: string | null; completed: boolean } | null,
  listedCategories: readonly { id: string }[],
): "open" | "completed" | "suspended" {
  if (!draft || draft.completed) return "completed";
  return listedCategories.some((c) => c.id === draft.categoryId) ? "open" : "suspended";
}
