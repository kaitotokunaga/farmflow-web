// 責務: 入金／出金（返金の行も）の取消（設計 §4.8・§5.3。WinUI CancelCashEntry）。行は消さず取消マーク。
//       正の入金に繋がる返金は、「返していない」と答えたものだけ一緒に取り消し、残すものがあれば止める。
//       触れた請求／支払の成分を再充当し（相殺の額が変わったものは締め直して reclosed、ほかは状態だけ。F-013）、充当が 0 になった充当先は決済済みの旗を下ろす。
//       未充当が増えたらその差を知らせの値にする
import "server-only";

import type { Overpay } from "@/core/overpay";
import { getDb, type Db } from "@/platform/db/client";
import { BusinessError } from "@/platform/errors";
import { runInTransaction } from "@/platform/tx/run-in-transaction";

import { cancelBlockedMessage, keptRefunds, type CancelCashEntryInput } from "../rules/cash";

import { cancelCashRows, lockCashEntryScope } from "./cash-entry-scope";
import { overpayOf, readPartnerBalance } from "./cash-state";
import { rebalanceAndWrite } from "./rebalance";

export async function cancelCashEntry(
  userId: string,
  input: CancelCashEntryInput,
  db: Db = getDb(),
): Promise<{ overpay: Overpay | null }> {
  return runInTransaction(db, userId, async (tx) => {
    const { entry, related, unitIds, scope } = await lockCashEntryScope(tx, input.entryId, input);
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
    await cancelCashRows(tx, ids);
    // 充当が減って相殺上限が上がるので成分を再充当する（相殺が増えうる。§4.10）
    await rebalanceAndWrite(tx, scope, { operatedUnitId: null, clearSettledIfNoCash: unitIds });

    const increased = (await readPartnerBalance(tx, entry.partnerId, entry.side)) - before;
    return { overpay: increased > 0 ? await overpayOf(tx, entry.partnerId, entry.side, increased) : null };
  });
}
