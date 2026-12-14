// 責務: 仕入明細の振り分け（元の総重量・付帯数量から一部を切り出す割り算と入力）。設計 2026-12-10-purchase-line-split §4.2・2026-12-11-purchase-fix-and-inbound-removal §4.5
import { z } from "zod";

import { Decimal } from "@/core/decimal";
import { Id } from "@/core/id";

import { DecimalText, DECIMAL_MESSAGE, Version } from "@/core/decimal-text";
import { GROSS_QUANTITY_MESSAGE, QUANTITY_MESSAGE } from "./purchase-input";

export const SPLIT_GROSS_MESSAGE = "元の総重量より小さい値を入れてください。全部なら［入力］で確定してください。";
export const SPLIT_AUXILIARY_MESSAGE = "元の付帯数量より小さい値を入れてください。";
/** 振り分けは未確定の明細から金額のある明細を作り支払の金額を変えるので、支払に入った仕入は拒む（設計 2026-12-14-settlements-close §6.5） */
export const SPLIT_PAID_MESSAGE = "支払に入っているため、振り分けできません。";

export const SplitLineInput = z.object({
  documentId: Id,
  version: Version,
  lineId: Id,
  grossQuantity: DecimalText.refine((v) => v !== null, GROSS_QUANTITY_MESSAGE),
  quantity: DecimalText.refine((v) => v !== null && !v.isZero(), QUANTITY_MESSAGE),
  unitPrice: DecimalText.refine((v) => v !== null, DECIMAL_MESSAGE),
  /** 新しい明細へ分ける付帯数量（空は 0 = 元に全部残す。設計 2026-12-11 §4.5） */
  auxiliaries: z
    .array(z.object({ auxiliaryQuantityTypeId: Id, quantity: DecimalText.transform((d) => d ?? Decimal.ZERO) }))
    .default([]),
  /** 新しい明細へ移す販売の紐づけ（sales_line_allocations の id） */
  moveAllocationIds: z.array(Id).default([]),
});
export type SplitLineInput = z.infer<typeof SplitLineInput>;

export type SplitResult =
  { ok: true; rest: Decimal; part: Decimal } | { ok: false; fieldErrors: Record<string, string[]> };

/** 振り分けられるのは、重量清算で未確定・総重量が正の明細（設計 §4.1。支払前かは保存の検査が見る） */
export const isSplittable = (line: { weightSettlement: boolean; settled: boolean; grossQuantity: Decimal | null }) =>
  line.weightSettlement && !line.settled && line.grossQuantity !== null && line.grossQuantity.sign() > 0;

const between = (v: Decimal, max: Decimal) => v.sign() > 0 && v.compare(max) < 0;

/** 元の明細から振り分ける分を切り出す。総重量の合計は変わらない */
export function splitLine(originalGross: Decimal, gross: Decimal): SplitResult {
  if (!between(gross, originalGross)) return { ok: false, fieldErrors: { grossQuantity: [SPLIT_GROSS_MESSAGE] } };
  return { ok: true, rest: originalGross.sub(gross), part: gross };
}

type Auxiliary = { typeId: string; quantity: Decimal };
export type SplitAuxiliariesResult =
  { ok: true; rest: Auxiliary[]; part: Auxiliary[] } | { ok: false; fieldErrors: Record<string, string[]> };

/** 付帯数量を分ける。分ける数量は 0 から元の同じ区分の数量まで（元に無い区分は 0 だけ）。0 は新しい明細に付けない */
export function splitAuxiliaries(
  original: readonly Auxiliary[],
  parts: readonly { auxiliaryQuantityTypeId: string; quantity: Decimal }[],
): SplitAuxiliariesResult {
  const part = new Map<string, Decimal>();
  const fieldErrors: Record<string, string[]> = {};
  for (const p of parts) {
    const max = original.find((a) => a.typeId === p.auxiliaryQuantityTypeId)?.quantity ?? Decimal.ZERO;
    const ok =
      !part.has(p.auxiliaryQuantityTypeId) &&
      (p.quantity.isZero() || (p.quantity.sign() > 0 && p.quantity.compare(max) <= 0));
    if (!ok) fieldErrors[`auxiliaries.${p.auxiliaryQuantityTypeId}`] = [SPLIT_AUXILIARY_MESSAGE];
    part.set(p.auxiliaryQuantityTypeId, p.quantity);
  }
  if (Object.keys(fieldErrors).length > 0) return { ok: false, fieldErrors };
  return {
    ok: true,
    rest: original.map((a) => ({ typeId: a.typeId, quantity: a.quantity.sub(part.get(a.typeId) ?? Decimal.ZERO) })),
    part: [...part].flatMap(([typeId, quantity]) => (quantity.isZero() ? [] : [{ typeId, quantity }])),
  };
}
