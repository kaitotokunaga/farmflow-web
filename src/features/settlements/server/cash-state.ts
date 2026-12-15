// 責務: 請求／支払の決済の状態の書き戻し（充当を読み、超過の充当を外し、状態の列を書く）と、取引先の未充当の読み取り（設計 §4.3・§4.6）。
//       version・版・交付ステータスは書かない（F-013、§9.1 の 4）。締め直しと入出金の書き込みが同じトランザクションの中で呼ぶ
import "server-only";

import { and, eq, exists, inArray, isNull, sql } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";

import type { Overpay } from "@/core/overpay";
import type { Db } from "@/platform/db/client";
import {
  cashAllocations,
  cashEntries,
  cashEntryBalances,
  purchaseDocuments,
  purchaseLines,
  settlementUnits,
} from "@/platform/db/schema";
import { notFound } from "@/platform/errors";
import { CANCEL_MARK } from "@/platform/tx/cancel-mark";

import { settleWithCash, type UnitAllocation } from "../rules/cash";
import type { SettlementState, Side } from "../rules/settlement-close";

/** rules/cash の並びは文字列の比較なので、作成時刻は必ずこの形（UTC・マイクロ秒までの固定幅）で読んで渡す */
export const sortableTime = (col: AnyPgColumn) =>
  sql<string>`to_char(${col} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US')`;

/** 所属の仕入に清算重量が未確定（金額 null）の明細があるか。未確定の判定はこれ 1 つ */
export async function hasUnconfirmedLine(db: Db, unitId: string): Promise<boolean> {
  const [row] = await db
    .select({ id: purchaseDocuments.id })
    .from(purchaseDocuments)
    .where(
      and(
        eq(purchaseDocuments.settlementUnitId, unitId),
        eq(purchaseDocuments.kind, "purchase"),
        exists(
          db
            .select({ one: sql`1` })
            .from(purchaseLines)
            .where(and(eq(purchaseLines.documentId, purchaseDocuments.id), isNull(purchaseLines.lineAmount))),
        ),
      ),
    )
    .limit(1);
  return row !== undefined;
}

/** その請求／支払への取り消していない充当（入金日と作成時刻つき） */
export function readUnitAllocations(db: Db, unitId: string): Promise<UnitAllocation[]> {
  return db
    .select({
      id: cashAllocations.id,
      cashEntryId: cashAllocations.cashEntryId,
      entryDate: cashEntries.entryDate,
      entryCreatedAt: sortableTime(cashEntries.createdAt),
      createdAt: sortableTime(cashAllocations.createdAt),
      amount: cashAllocations.amount,
      allocationDate: cashAllocations.allocationDate,
    })
    .from(cashAllocations)
    .innerJoin(cashEntries, eq(cashEntries.id, cashAllocations.cashEntryId))
    .where(and(eq(cashAllocations.settlementUnitId, unitId), eq(cashAllocations.cancelled, false)));
}

/** 取引先の未充当。未リンクの返金があれば 符号つき合計 − 請求充当、無ければ未充当の合計（partner_activity_summaries の balances と同じ。停止中も読む） */
export async function readPartnerBalance(db: Db, partnerId: string, side: Side): Promise<number> {
  const b = cashEntryBalances;
  const [row] = await db
    .select({
      balance: sql<number>`COALESCE(CASE WHEN sum(${b.unlinkedRefundAmount}) > 0
        THEN sum(${b.amount}) - sum(${b.allocatedAmount}) ELSE sum(${b.unallocatedAmount}) END, 0)::integer`.mapWith(
        Number,
      ),
    })
    .from(b)
    .where(and(eq(b.partnerId, partnerId), eq(b.side, side)));
  return row.balance;
}

/** 締めた対象額と今の充当から状態を出し、超過の充当を外し（取消＋残す額の行）、状態の列を書く。外した額があれば知らせの値 */
export async function settleUnitCash(
  tx: Db,
  unit: { id: string; side: Side; partnerId: string; hasBeenFullySettled: boolean },
  amounts: { targetAmount: number; amountUnconfirmed: boolean },
): Promise<{ state: SettlementState; overpay: Overpay | null }> {
  const r = settleWithCash({
    ...amounts,
    hasBeenFullySettled: unit.hasBeenFullySettled,
    allocations: await readUnitAllocations(tx, unit.id),
  });
  if (r.cancelIds.length > 0) {
    await tx
      .update(cashAllocations)
      .set(CANCEL_MARK)
      .where(and(inArray(cashAllocations.id, r.cancelIds), eq(cashAllocations.cancelled, false)));
  }
  if (r.keep.length > 0) {
    await tx.insert(cashAllocations).values(r.keep.map((k) => ({ ...k, side: unit.side, settlementUnitId: unit.id })));
  }
  const { allocatedTotal, difference, cashProgress, needsSettlement, hasBeenFullySettled } = r.state;
  await tx
    .update(settlementUnits)
    .set({ allocatedTotal, difference, cashProgress, needsSettlement, hasBeenFullySettled })
    .where(eq(settlementUnits.id, unit.id));
  const overpay =
    r.released > 0
      ? { side: unit.side, amount: r.released, balance: await readPartnerBalance(tx, unit.partnerId, unit.side) }
      : null;
  return { state: r.state, overpay };
}

/** 入出金の書き込みの入口: 請求／支払を行ロックして読む。無い・取り消した・side が違う（入金を支払へ）は not_found（writeSettlementState は確かめない） */
export async function lockCashUnit(tx: Db, unitId: string, side: Side) {
  const [unit] = await tx
    .select({
      id: settlementUnits.id,
      side: settlementUnits.side,
      partnerId: settlementUnits.partnerId,
      voidedAt: settlementUnits.voidedAt,
      difference: settlementUnits.difference,
      cashProgress: settlementUnits.cashProgress,
      needsSettlement: settlementUnits.needsSettlement,
    })
    .from(settlementUnits)
    .where(eq(settlementUnits.id, unitId))
    .for("update");
  if (!unit || unit.voidedAt !== null || unit.side !== side) throw notFound();
  return unit;
}

/** 状態だけの書き戻し。請求／支払を行ロックし、締めた金額の列（target_amount）と今の未確定で settleUnitCash */
export async function writeSettlementState(tx: Db, unitId: string): Promise<{ overpay: Overpay | null }> {
  const [unit] = await tx
    .select({
      id: settlementUnits.id,
      side: settlementUnits.side,
      partnerId: settlementUnits.partnerId,
      hasBeenFullySettled: settlementUnits.hasBeenFullySettled,
      targetAmount: settlementUnits.targetAmount,
    })
    .from(settlementUnits)
    .where(eq(settlementUnits.id, unitId))
    .for("update");
  if (!unit) throw notFound();
  const { overpay } = await settleUnitCash(tx, unit, {
    targetAmount: unit.targetAmount,
    amountUnconfirmed: await hasUnconfirmedLine(tx, unitId),
  });
  return { overpay };
}
