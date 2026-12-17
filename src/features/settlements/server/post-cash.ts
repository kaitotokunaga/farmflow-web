// 責務: 請求／支払からの入金／出金の登録（設計 §4.1・§5.3。WinUI PostCash）。請求／支払を行ロックして確かめ、入金の行と差額までの充当 1 行を足し、状態だけを書き戻す。
//       version・版・交付ステータスは変えない（F-013）。余りは未充当になり、その額を知らせの値として返す
import "server-only";

import type { Overpay } from "@/core/overpay";
import { getDb, type Db } from "@/platform/db/client";
import { BusinessError } from "@/platform/errors";
import { runInTransaction } from "@/platform/tx/run-in-transaction";

import { cashClosedCopy, isCashClosed, postCashAllocation, type PostCashInput } from "../rules/cash";
import { payableWeightBlocked } from "../rules/settlement-input";

import { insertPostedCash } from "./cash-posting";
import { hasUnconfirmedLine, lockCashUnit, overpayOf, writeSettlementState } from "./cash-state";

export async function postCash(
  userId: string,
  input: PostCashInput,
  db: Db = getDb(),
): Promise<{ overpay: Overpay | null }> {
  return runInTransaction(db, userId, async (tx) => {
    const unit = await lockCashUnit(tx, input.unitId, input.side);
    if (unit.side === "payable" && (await hasUnconfirmedLine(tx, unit.id)))
      throw new BusinessError("rule_violation", payableWeightBlocked("出金").fact);
    if (isCashClosed(unit)) throw new BusinessError("rule_violation", cashClosedCopy(unit.side).fact);

    const allocated = postCashAllocation(input.amount, unit.difference);
    await insertPostedCash(tx, unit, { amount: input.amount, allocated, entryDate: input.entryDate, memo: input.memo });
    await writeSettlementState(tx, unit.scope, unit.id);

    const rest = input.amount - allocated;
    return { overpay: rest === 0 ? null : await overpayOf(tx, unit.partnerId, unit.side, rest) };
  });
}
