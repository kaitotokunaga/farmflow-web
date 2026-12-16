// 責務: 取引先の未充当入金／出金を請求／支払に充てる（設計 §4.2・§5.3。WinUI ApplyPartnerBalance）。現金の行は増えない。
//       ロックは 請求／支払 → その取引先の入金（ID 昇順）の順。入金をロックしてから未充当を読み直し、ロックした入金だけから充てる（同時の充当で入金額を超えない。§5.4）
import "server-only";

import { getDb, type Db } from "@/platform/db/client";
import { cashAllocations } from "@/platform/db/schema";
import { BusinessError } from "@/platform/errors";
import { runInTransaction } from "@/platform/tx/run-in-transaction";

import { balanceApplyAmount, CASH_MESSAGES, noRoomCopy, planFifo, type ApplyPartnerBalanceInput } from "../rules/cash";
import { payableWeightBlocked } from "../rules/settlement-input";

import { hasUnconfirmedLine, lockCashUnit, lockPartnerSources, writeSettlementState } from "./cash-state";

export async function applyPartnerBalance(
  userId: string,
  input: ApplyPartnerBalanceInput,
  db: Db = getDb(),
): Promise<void> {
  await runInTransaction(db, userId, async (tx) => {
    const unit = await lockCashUnit(tx, input.unitId, input.side);
    // クローズ扱いは見ない（差額 0 は下の noRoom で止まる。支払の「決済済みでない」も差額 > 0 で満たす）
    if (unit.side === "payable" && (await hasUnconfirmedLine(tx, unit.id)))
      throw new BusinessError("rule_violation", payableWeightBlocked("充当").fact);

    const { sources, balance } = await lockPartnerSources(tx, unit.partnerId, unit.side);
    if (input.amount > balance) throw new BusinessError("rule_violation", CASH_MESSAGES.overBalance);
    const amount = balanceApplyAmount(input.amount, unit.difference);
    if (amount === 0) throw new BusinessError("rule_violation", noRoomCopy(unit.side).message);

    const plan = planFifo(sources, amount, input.allocationDate);
    if (plan.remaining > 0) throw new BusinessError("rule_violation", CASH_MESSAGES.allocationBeforeEntry);

    await tx.insert(cashAllocations).values(
      plan.allocations.map((a) => ({
        ...a,
        side: unit.side,
        settlementUnitId: unit.id,
        allocationDate: input.allocationDate,
      })),
    );
    await writeSettlementState(tx, unit.scope, unit.id);
  });
}
