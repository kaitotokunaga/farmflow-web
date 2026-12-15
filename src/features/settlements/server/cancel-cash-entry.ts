// 責務: 入金／出金（返金の行も）の取消（設計 §4.8・§5.3。WinUI CancelCashEntry）。行は消さず取消マーク。
//       正の入金に繋がる返金は、「返していない」と答えたものだけ一緒に取り消し、残すものがあれば止める。
//       触れた請求／支払は状態だけ書き戻し（version・版は書かない。F-013）、充当が 0 になったら決済済みの旗を下ろす。未充当が増えたらその差を知らせの値にする
import "server-only";

import { and, eq, inArray, or } from "drizzle-orm";

import type { Overpay } from "@/core/overpay";
import { getDb, type Db } from "@/platform/db/client";
import { cashAllocations, cashEntries, cashRefundAllocations } from "@/platform/db/schema";
import { BusinessError } from "@/platform/errors";
import { CANCEL_MARK } from "@/platform/tx/cancel-mark";
import { runInTransaction } from "@/platform/tx/run-in-transaction";

import { cancelBlockedMessage, keptRefunds, type CancelCashEntryInput } from "../rules/cash";

import { lockCashEntryScope } from "./cash-entry-scope";
import { overpayOf, readPartnerBalance, writeSettlementState } from "./cash-state";

export async function cancelCashEntry(
  userId: string,
  input: CancelCashEntryInput,
  db: Db = getDb(),
): Promise<{ overpay: Overpay | null }> {
  return runInTransaction(db, userId, async (tx) => {
    const { entry, related, unitIds } = await lockCashEntryScope(tx, input.entryId);
    const before = await readPartnerBalance(tx, entry.partnerId, entry.side);
    // 額は返金の行の全額（WinUI keepRefunds.Sum(r => -r.Amount)。返金充当の額ではない）
    const kept = keptRefunds(related, input.cancelRefundIds);
    if (kept.length > 0)
      throw new BusinessError(
        "rule_violation",
        cancelBlockedMessage(
          entry.side,
          kept.reduce((sum, r) => sum + Math.abs(r.amount), 0),
        ),
      );

    // 行は④の後のこの文で読む（ロックの前に読んだ id では取り消さない）
    const ids = [entry.id, ...related.map((r) => r.id)];
    await tx
      .update(cashAllocations)
      .set(CANCEL_MARK)
      .where(and(inArray(cashAllocations.cashEntryId, ids), eq(cashAllocations.cancelled, false)));
    await tx
      .update(cashRefundAllocations)
      .set(CANCEL_MARK)
      .where(
        and(
          or(inArray(cashRefundAllocations.sourceEntryId, ids), inArray(cashRefundAllocations.refundEntryId, ids)),
          eq(cashRefundAllocations.cancelled, false),
        ),
      );
    await tx
      .update(cashEntries)
      .set(CANCEL_MARK)
      .where(and(inArray(cashEntries.id, ids), eq(cashEntries.cancelled, false)));
    for (const unitId of unitIds) await writeSettlementState(tx, unitId, { clearSettledIfNoCash: true });

    const increased = (await readPartnerBalance(tx, entry.partnerId, entry.side)) - before;
    return { overpay: increased > 0 ? await overpayOf(tx, entry.partnerId, entry.side, increased) : null };
  });
}
