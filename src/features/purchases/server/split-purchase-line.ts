// 責務: 仕入明細の振り分け（元の明細から総重量の一部を切り出し、確定した明細として後ろに足す）を伝票 1 の保存で通す。設計 2026-12-10-purchase-line-split §4.3
import "server-only";

import { getDb, type Db } from "@/platform/db/client";
import { BusinessError, INVALID_INPUT_MESSAGE } from "@/platform/errors";

import { isSplittable, splitLine, type SplitLineInput } from "../rules/line-split";

import { savePurchase } from "./save-purchase";
import { readLineEditInput } from "./settle-purchase-line";

export async function splitPurchaseLine(
  userId: string,
  input: SplitLineInput,
  db: Db = getDb(),
): Promise<{ id: string; version: number }> {
  const { save, index } = await readLineEditInput(db, input);
  const original = save.lines[index];
  // 画面が古いと、確定済み・総重量が正でない明細が来うる
  if (
    !isSplittable({
      weightSettlement: original.pricingMode === "weight_settlement",
      settled: original.quantity !== null,
      grossQuantity: original.grossQuantity,
    })
  )
    throw new BusinessError("invalid_input", INVALID_INPUT_MESSAGE);

  const r = splitLine(
    {
      grossQuantity: original.grossQuantity!, // isSplittable が null でないことを確かめた
      inboundQuantity: original.inboundQuantity!,
      strict: original.requiresStrictInboundQuantity,
    },
    { grossQuantity: input.grossQuantity!, inboundQuantity: input.inboundQuantity },
  );
  if (!r.ok) throw new BusinessError("invalid_input", INVALID_INPUT_MESSAGE, r.fieldErrors);

  save.lines.splice(
    index,
    1,
    { ...original, ...r.rest },
    {
      ...original,
      ...r.part,
      id: null,
      quantity: input.quantity,
      unitPrice: input.unitPrice,
      memo: "",
      internalMemo: "",
      auxiliaries: [], // 付帯数量は元の明細に残す（設計 §4.3）
    },
  );
  await savePurchase(userId, save, db);
  return { id: input.documentId, version: input.version + 1 };
}
