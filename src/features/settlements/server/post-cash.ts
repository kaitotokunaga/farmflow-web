// 責務: 請求／支払からの入金／出金の登録（設計 §4.1・§5.3。WinUI PostCash）。請求／支払を行ロックして確かめ、入金の行と差額までの充当 1 行を足し、状態だけを書き戻す。
//       version・版・交付ステータスは変えない（F-013）。余りは未充当になり、その額を知らせの値として返す
import "server-only";

import type { Overpay } from "@/core/overpay";
import { getDb, type Db } from "@/platform/db/client";
import { cashAllocations, cashEntries } from "@/platform/db/schema";
import { BusinessError } from "@/platform/errors";
import { runInTransaction } from "@/platform/tx/run-in-transaction";

import { cashClosedCopy, isCashClosed, postCashAllocation, type PostCashInput } from "../rules/cash";
import { payableWeightBlocked } from "../rules/settlement-input";

import { hasUnconfirmedLine, lockCashUnit, readPartnerBalance, writeSettlementState } from "./cash-state";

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

    const [entry] = await tx
      .insert(cashEntries)
      .values({
        side: unit.side,
        partnerId: unit.partnerId,
        entryDate: input.entryDate,
        amount: input.amount,
        memo: input.memo,
      })
      .returning({ id: cashEntries.id });
    const allocated = postCashAllocation(input.amount, unit.difference);
    if (allocated > 0) {
      await tx.insert(cashAllocations).values({
        side: unit.side,
        cashEntryId: entry.id,
        settlementUnitId: unit.id,
        amount: allocated,
        allocationDate: input.entryDate,
      });
    }
    await writeSettlementState(tx, unit.id);

    const rest = input.amount - allocated;
    if (rest === 0) return { overpay: null };
    return {
      overpay: { side: unit.side, amount: rest, balance: await readPartnerBalance(tx, unit.partnerId, unit.side) },
    };
  });
}
