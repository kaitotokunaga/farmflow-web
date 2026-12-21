// 責務: 入金／出金（返金の行も）の修正（設計 §4.8・§5.3・§5.4。WinUI ReplaceCashEntry SBS:1256-1351）。元の行は取消マーク、新しい行を足し（replaces_entry_id = 元）、
//       元の請求充当を新しい行から付け直し（部屋は元を取り消して締め直した後の差額）、残す返金には元からその返金への返金充当の額で付け直す（F-061 の 12）。
//       付け直しの原資は新しい行だけ。取消の後に成分を再充当し（相殺の額が変わったものは reclosed）、付け直した後は状態だけ書き戻す（F-013。旗は下ろさない）。
//       未充当が増えたらその差を知らせの値にする
import "server-only";

import { and, asc, eq, inArray, sql } from "drizzle-orm";

import type { Overpay } from "@/core/overpay";
import { getDb, type Db } from "@/platform/db/client";
import { cashAllocations, cashEntries, cashRefundAllocations, settlementUnits } from "@/platform/db/schema";
import { BusinessError, notFound } from "@/platform/errors";
import { runInTransaction } from "@/platform/tx/run-in-transaction";

import {
  CASH_MESSAGES,
  keptRefunds,
  planReapply,
  refundToCashMessage,
  replaceShortage,
  type ReplaceCashEntryInput,
  type ReplaceClaim,
} from "../rules/cash";

import { cancelCashRows, lockCashEntryScope } from "./cash-entry-scope";
import { overpayOf, readPartnerBalance, sortableTime, writeSettlementState } from "./cash-state";
import { rebalanceAndWrite } from "./rebalance";

export async function replaceCashEntry(
  userId: string,
  input: ReplaceCashEntryInput,
  db: Db = getDb(),
): Promise<{ id: string; overpay: Overpay | null }> {
  return runInTransaction(db, userId, async (tx) => {
    const { entry, related, unitIds, scope } = await lockCashEntryScope(tx, input.entryId, input);
    if (entry.side !== input.side) throw notFound();
    if (entry.amount < 0 && input.amount > 0)
      throw new BusinessError("rule_violation", refundToCashMessage(entry.side));
    const before = await readPartnerBalance(tx, entry.partnerId, entry.side);

    // 充当・返金充当は④の後に読む。不足の試算は WinUI と同じく全部の充当で、付け直しは削除していない請求／支払（= ロックした unitIds）の充当だけ（WinUI は見つからない請求を飛ばす）
    const claims = await tx
      .select({
        id: cashAllocations.id,
        unitId: cashAllocations.settlementUnitId,
        amount: cashAllocations.amount,
        allocationDate: cashAllocations.allocationDate,
        createdAt: sortableTime(cashAllocations.createdAt),
        voided: sql<boolean>`${settlementUnits.voidedAt} IS NOT NULL`,
      })
      .from(cashAllocations)
      .innerJoin(settlementUnits, eq(settlementUnits.id, cashAllocations.settlementUnitId))
      .where(and(eq(cashAllocations.cashEntryId, entry.id), eq(cashAllocations.cancelled, false)));
    const liveClaims: ReplaceClaim[] = claims.filter((c) => !c.voided);
    const kept = keptRefunds(related, input.cancelRefundIds);
    // 残す額は元からその返金への返金充当の額（WinUI の返金の全額でない。F-061 の 12）
    const keptLinks =
      kept.length === 0
        ? []
        : await tx
            .select({
              refundEntryId: cashRefundAllocations.refundEntryId,
              amount: sql<number>`sum(${cashRefundAllocations.amount})::integer`.mapWith(Number),
            })
            .from(cashRefundAllocations)
            .where(
              and(
                eq(cashRefundAllocations.sourceEntryId, entry.id),
                inArray(
                  cashRefundAllocations.refundEntryId,
                  kept.map((r) => r.id),
                ),
                eq(cashRefundAllocations.cancelled, false),
              ),
            )
            .groupBy(cashRefundAllocations.refundEntryId);
    const shortage = replaceShortage(
      entry.side,
      input.amount,
      claims,
      keptLinks.reduce((sum, l) => sum + l.amount, 0),
    );
    if (shortage) throw new BusinessError("rule_violation", shortage);
    if (kept.some((r) => r.entryDate < input.entryDate))
      throw new BusinessError("rule_violation", CASH_MESSAGES.refundBeforeEntry);

    const dropped = related.filter((r) => !kept.includes(r)).map((r) => r.id);
    await cancelCashRows(tx, [entry.id, ...dropped]);
    const [next] = await tx
      .insert(cashEntries)
      .values({
        side: entry.side,
        partnerId: entry.partnerId,
        entryDate: input.entryDate,
        amount: input.amount,
        memo: input.memo ?? entry.memo,
        replacesEntryId: entry.id,
      })
      .returning({ id: cashEntries.id });

    // 部屋 = 元を取り消して成分を再充当した後の差額（WinUI は付け直しの前に RecalculateUnit して max(0, Difference)。相殺が増えた分だけ部屋は減る。§4.10）
    await rebalanceAndWrite(tx, scope, { operatedUnitId: null });
    const claimUnitIds = [...new Set(liveClaims.map((c) => c.unitId))].sort();
    const rooms =
      claimUnitIds.length === 0
        ? {}
        : Object.fromEntries(
            (
              await tx
                .select({ id: settlementUnits.id, difference: settlementUnits.difference })
                .from(settlementUnits)
                .where(inArray(settlementUnits.id, claimUnitIds))
                .orderBy(asc(settlementUnits.id))
            ).map((u) => [u.id, Math.max(0, u.difference)]),
          );
    const reapply = planReapply(liveClaims, input.amount, input.entryDate, rooms);
    if (reapply.length > 0)
      await tx.insert(cashAllocations).values(
        reapply.map((r) => ({
          side: entry.side,
          cashEntryId: next.id,
          settlementUnitId: r.unitId,
          amount: r.amount,
          allocationDate: r.allocationDate,
        })),
      );
    const links = keptLinks.filter((l) => l.amount > 0);
    if (links.length > 0)
      await tx.insert(cashRefundAllocations).values(
        links.map((l) => ({
          side: entry.side,
          sourceEntryId: next.id,
          refundEntryId: l.refundEntryId,
          amount: l.amount,
        })),
      );

    // 付け直しは再充当の後の差額までなので相殺上限は相殺合計を下回らず、相殺は変わらない（状態だけ）
    for (const unitId of unitIds) await writeSettlementState(tx, scope, unitId);
    const increased = (await readPartnerBalance(tx, entry.partnerId, entry.side)) - before;
    return {
      id: next.id,
      overpay: increased > 0 ? await overpayOf(tx, entry.partnerId, entry.side, increased) : null,
    };
  });
}
