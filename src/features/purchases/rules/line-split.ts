// 責務: 仕入明細の振り分け（元の総重量・入庫重量から一部を切り出す割り算と入力）。設計 2026-12-10-purchase-line-split §4.2
import { z } from "zod";

import { Decimal } from "@/core/decimal";
import { Id } from "@/core/id";

import { DecimalText, DECIMAL_MESSAGE, Version } from "@/core/decimal-text";
import { GROSS_QUANTITY_MESSAGE, QUANTITY_MESSAGE } from "./purchase-input";

export const SPLIT_GROSS_MESSAGE = "元の総重量より小さい値を入れてください。全部なら［入力］で確定してください。";
export const SPLIT_INBOUND_MESSAGE = "元の入庫重量より小さい値を入れてください。";

/** 入庫重量は厳密な区分だけ。空なら振り分ける総重量を使う */
export const SplitLineInput = z.object({
  documentId: Id,
  version: Version,
  lineId: Id,
  grossQuantity: DecimalText.refine((v) => v !== null, GROSS_QUANTITY_MESSAGE),
  inboundQuantity: DecimalText,
  quantity: DecimalText.refine((v) => v !== null && !v.isZero(), QUANTITY_MESSAGE),
  unitPrice: DecimalText.refine((v) => v !== null, DECIMAL_MESSAGE),
});
export type SplitLineInput = z.infer<typeof SplitLineInput>;

type Weights = { grossQuantity: Decimal; inboundQuantity: Decimal };
export type SplitResult =
  { ok: true; rest: Weights; part: Weights } | { ok: false; fieldErrors: Record<string, string[]> };

/** 振り分けられるのは、重量清算で未確定・総重量が正の明細（設計 §4.1。支払前かは保存の検査が見る） */
export const isSplittable = (line: { weightSettlement: boolean; settled: boolean; grossQuantity: Decimal | null }) =>
  line.weightSettlement && !line.settled && line.grossQuantity !== null && line.grossQuantity.sign() > 0;

const between = (v: Decimal, max: Decimal) => v.sign() > 0 && v.compare(max) < 0;

/** 元の明細から振り分ける分を切り出す。総重量・入庫重量の合計は変わらない */
export function splitLine(
  original: Weights & { strict: boolean },
  input: { grossQuantity: Decimal; inboundQuantity: Decimal | null },
): SplitResult {
  const gross = input.grossQuantity;
  if (!between(gross, original.grossQuantity))
    return { ok: false, fieldErrors: { grossQuantity: [SPLIT_GROSS_MESSAGE] } };
  const inbound = original.strict ? (input.inboundQuantity ?? gross) : gross;
  // 厳密でない区分の入庫重量は総重量の写し（元も同じ値なので、引いた後も写しのまま）
  if (original.strict && !between(inbound, original.inboundQuantity))
    return { ok: false, fieldErrors: { inboundQuantity: [SPLIT_INBOUND_MESSAGE] } };
  return {
    ok: true,
    rest: { grossQuantity: original.grossQuantity.sub(gross), inboundQuantity: original.inboundQuantity.sub(inbound) },
    part: { grossQuantity: gross, inboundQuantity: inbound },
  };
}
