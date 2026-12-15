// 責務: 取引先の未充当入金／出金の返金／返還（設計 §4.7・§5.3。WinUI RefundPartnerBalance）。負の入金の行 1 行と、FIFO で満額の返金充当を足す。
//       請求／支払には触れない。原資は applyPartnerBalance と同じく、行ロックした入金だけ（同時の返金・充当で入金額を超えない。§5.4）
import "server-only";

import { eq } from "drizzle-orm";

import { getDb, type Db } from "@/platform/db/client";
import { cashEntries, cashRefundAllocations, partners } from "@/platform/db/schema";
import { BusinessError, notFound } from "@/platform/errors";
import { runInTransaction } from "@/platform/tx/run-in-transaction";

import { CASH_MESSAGES, defaultRefundMemo, planFifo, type RefundPartnerBalanceInput } from "../rules/cash";

import { lockPartnerSources } from "./cash-state";

export async function refundPartnerBalance(
  userId: string,
  input: RefundPartnerBalanceInput,
  db: Db = getDb(),
): Promise<void> {
  await runInTransaction(db, userId, async (tx) => {
    // 停止中の取引先も返せる（自社は取引先詳細に出ない）
    const [partner] = await tx
      .select({ isSystemCompany: partners.isSystemCompany })
      .from(partners)
      .where(eq(partners.id, input.partnerId));
    if (!partner || partner.isSystemCompany) throw notFound();

    const { sources, balance } = await lockPartnerSources(tx, input.partnerId, input.side);
    if (input.amount > balance) throw new BusinessError("rule_violation", CASH_MESSAGES.refundOverBalance);
    const plan = planFifo(sources, input.amount, input.refundDate);
    if (plan.remaining > 0) throw new BusinessError("rule_violation", CASH_MESSAGES.refundBeforeEntry);

    const [refund] = await tx
      .insert(cashEntries)
      .values({
        side: input.side,
        partnerId: input.partnerId,
        entryDate: input.refundDate,
        amount: -input.amount,
        memo: input.memo ?? defaultRefundMemo(input.side),
      })
      .returning({ id: cashEntries.id });
    await tx.insert(cashRefundAllocations).values(
      plan.allocations.map((a) => ({
        side: input.side,
        sourceEntryId: a.cashEntryId,
        refundEntryId: refund.id,
        amount: a.amount,
      })),
    );
  });
}
