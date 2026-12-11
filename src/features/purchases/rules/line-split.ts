// 責務: 仕入明細の振り分け（元の総重量から一部を切り出す割り算と入力）。設計 2026-12-10-purchase-line-split §4.2
import { z } from "zod";

import { Decimal } from "@/core/decimal";
import { Id } from "@/core/id";

import { DecimalText, DECIMAL_MESSAGE, Version } from "@/core/decimal-text";
import { GROSS_QUANTITY_MESSAGE, QUANTITY_MESSAGE } from "./purchase-input";

export const SPLIT_GROSS_MESSAGE = "元の総重量より小さい値を入れてください。全部なら［入力］で確定してください。";

export const SplitLineInput = z.object({
  documentId: Id,
  version: Version,
  lineId: Id,
  grossQuantity: DecimalText.refine((v) => v !== null, GROSS_QUANTITY_MESSAGE),
  quantity: DecimalText.refine((v) => v !== null && !v.isZero(), QUANTITY_MESSAGE),
  unitPrice: DecimalText.refine((v) => v !== null, DECIMAL_MESSAGE),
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
