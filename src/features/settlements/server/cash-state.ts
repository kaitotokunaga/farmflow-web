// 責務: 請求／支払の決済の状態の書き戻し（充当を読み、超過の充当を外し、状態の列を書く）と、取引先の未充当の読み取り（設計 §4.3・§4.6）。
//       version・版・交付ステータスは書かない（F-013、§9.1 の 4）。締め直しと入出金の書き込みが同じトランザクションの中で呼ぶ
import "server-only";

import { and, asc, eq, exists, gt, inArray, isNull, sql } from "drizzle-orm";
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

import { settleWithCash, type FifoSource, type UnitAllocation } from "../rules/cash";
import type { SettlementState, Side } from "../rules/settlement-close";

import { assertInScope, lockSettlementScope, type SettlementScope } from "./settlement-scope";

/** rules/cash の並びは文字列の比較なので、作成時刻は必ずこの形（UTC・マイクロ秒までの固定幅）で読んで渡す */
export const sortableTime = (col: AnyPgColumn) =>
  sql<string>`to_char(${col} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US')`;

/** 所属の仕入に清算重量が未確定（金額 null）の明細があるか。未確定の判定はこれ 1 つ */
export async function hasUnconfirmedLine(db: Db, unitId: string): Promise<boolean> {
  return (await unconfirmedUnitIds(db, [unitId])).has(unitId);
}

/** unitIds のうち、所属の仕入に清算重量が未確定の明細があるもの */
export async function unconfirmedUnitIds(db: Db, unitIds: readonly string[]): Promise<Set<string>> {
  if (unitIds.length === 0) return new Set();
  const rows = await db
    .selectDistinct({ unitId: purchaseDocuments.settlementUnitId })
    .from(purchaseDocuments)
    .where(
      and(
        inArray(purchaseDocuments.settlementUnitId, [...unitIds]),
        eq(purchaseDocuments.kind, "purchase"),
        exists(
          db
            .select({ one: sql`1` })
            .from(purchaseLines)
            .where(and(eq(purchaseLines.documentId, purchaseDocuments.id), isNull(purchaseLines.lineAmount))),
        ),
      ),
    );
  return new Set(rows.flatMap((r) => (r.unitId === null ? [] : [r.unitId])));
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
      entryAmount: cashEntries.amount,
      entryCancelled: cashEntries.cancelled,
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

/**
 * 未充当を消費する処理（充当・返金）の原資: その取引先・side の取り消していない正の入金を ID 昇順で行ロックし、
 * ロックの後の別の文で未充当を読み直す（READ COMMITTED なので、先に使った人のコミットが見える）。
 * 原資はロックした入金だけ（ロックの後にコミットされた入金はロックを持たないので使わない）。未充当 = min(取引先の未充当, ロックした入金の未充当の和)
 */
export async function lockPartnerSources(
  tx: Db,
  partnerId: string,
  side: Side,
): Promise<{ sources: FifoSource[]; balance: number }> {
  const locked = (
    await tx
      .select({ id: cashEntries.id })
      .from(cashEntries)
      .where(
        and(
          eq(cashEntries.partnerId, partnerId),
          eq(cashEntries.side, side),
          eq(cashEntries.cancelled, false),
          gt(cashEntries.amount, 0),
        ),
      )
      .orderBy(asc(cashEntries.id))
      .for("update")
  ).map((e) => e.id);
  const sources =
    locked.length === 0
      ? []
      : await tx
          .select({
            id: cashEntries.id,
            entryDate: cashEntries.entryDate,
            createdAt: sortableTime(cashEntries.createdAt),
            unallocated: cashEntryBalances.unallocatedAmount,
          })
          .from(cashEntryBalances)
          .innerJoin(cashEntries, eq(cashEntries.id, cashEntryBalances.cashEntryId))
          .where(and(inArray(cashEntries.id, locked), gt(cashEntryBalances.unallocatedAmount, 0)));
  const lockedBalance = sources.reduce((sum, e) => sum + e.unallocated, 0);
  return { sources, balance: Math.min(await readPartnerBalance(tx, partnerId, side), lockedBalance) };
}

/** 過入金の知らせの値。balance は書いた後の取引先の未充当 */
export async function overpayOf(tx: Db, partnerId: string, side: Side, amount: number): Promise<Overpay> {
  return { side, partnerId, amount, balance: await readPartnerBalance(tx, partnerId, side) };
}

/**
 * 締めた対象額と今の充当から状態を出し、超過の充当を外し（取消＋残す額の行）、状態の列を書く。外した額があれば知らせの値。
 * 書くのはトークンに入った行だけ。充当を持つ入金は呼び手が先に lockAllocatedEntries でロックしておく
 */
export async function settleUnitCash(
  tx: Db,
  scope: SettlementScope,
  unit: { id: string; side: Side; partnerId: string; hasBeenFullySettled: boolean },
  amounts: { targetAmount: number; amountUnconfirmed: boolean },
  opts: { clearSettledIfNoCash?: boolean } = {},
): Promise<{ state: SettlementState; overpay: Overpay | null }> {
  assertInScope(scope, unit.id);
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
  // 入出金の取消の充当先は、導出の後に充当が 0 なら旗を下ろす（WinUI ClearSettledFlagIfNoCash は RecalculateUnit の後。対象額 0 で paid でも下ろす）
  if (opts.clearSettledIfNoCash && r.state.allocatedTotal === 0)
    r.state = { ...r.state, hasBeenFullySettled: false, needsSettlement: false };
  const { allocatedTotal, difference, cashProgress, needsSettlement, hasBeenFullySettled } = r.state;
  await tx
    .update(settlementUnits)
    .set({ allocatedTotal, difference, cashProgress, needsSettlement, hasBeenFullySettled })
    .where(eq(settlementUnits.id, unit.id));
  const overpay = r.released > 0 ? await overpayOf(tx, unit.partnerId, unit.side, r.released) : null;
  return { state: r.state, overpay };
}

/** 入出金の書き込みの入口: 請求／支払を（自分だけ）lockSettlementScope でロックして読む。無い・取り消した・side が違う（入金を支払へ）は not_found（writeSettlementState は確かめない） */
export async function lockCashUnit(tx: Db, unitId: string, side: Side) {
  const scope = await lockSettlementScope(tx, [unitId], { component: false });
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
    .where(eq(settlementUnits.id, unitId));
  if (!unit || unit.voidedAt !== null || unit.side !== side) throw notFound();
  return { ...unit, scope };
}

/** clearIfNoCash（入出金の取消の充当先）で取り消していない充当が 0 なら決済済みの旗を下ろした値、ほかは今の値（WinUI ClearSettledFlagIfNoCash） */
export async function settledFlagAfterCancel(
  tx: Db,
  unit: { id: string; hasBeenFullySettled: boolean },
  clearIfNoCash: boolean,
): Promise<boolean> {
  if (!clearIfNoCash || !unit.hasBeenFullySettled) return unit.hasBeenFullySettled;
  const allocations = await readUnitAllocations(tx, unit.id);
  return allocations.reduce((sum, a) => sum + a.amount, 0) !== 0;
}

/**
 * 状態だけの書き戻し。トークンに入った（ロック済みの）請求／支払の、締めた金額の列（target_amount）と今の未確定で settleUnitCash。
 * clearSettledIfNoCash: 取り消していない充当が 0 なら決済済みの旗を下ろしてから（WinUI ClearSettledFlagIfNoCash。入出金の取消だけが使う）
 */
export async function writeSettlementState(
  tx: Db,
  scope: SettlementScope,
  unitId: string,
  opts: { clearSettledIfNoCash?: boolean } = {},
): Promise<{ overpay: Overpay | null }> {
  assertInScope(scope, unitId);
  const [unit] = await tx
    .select({
      id: settlementUnits.id,
      side: settlementUnits.side,
      partnerId: settlementUnits.partnerId,
      hasBeenFullySettled: settlementUnits.hasBeenFullySettled,
      targetAmount: settlementUnits.targetAmount,
    })
    .from(settlementUnits)
    .where(eq(settlementUnits.id, unitId));
  if (!unit) throw notFound();
  unit.hasBeenFullySettled = await settledFlagAfterCancel(tx, unit, opts.clearSettledIfNoCash ?? false);
  const { overpay } = await settleUnitCash(
    tx,
    scope,
    unit,
    { targetAmount: unit.targetAmount, amountUnconfirmed: await hasUnconfirmedLine(tx, unitId) },
    opts,
  );
  return { overpay };
}
