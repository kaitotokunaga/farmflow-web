// 責務: 繰越の読み取り（readCarryoverLinks）と、再充当の後の実際の差額（liveDifference。計画で決めたこと 2・18）。
//       書き込みは持たない（繰越の取込・削除のユースケースが書く）
import "server-only";

import { and, asc, eq, sql } from "drizzle-orm";

import type { Db } from "@/platform/db/client";
import { carryovers, cashAllocations, settlementUnits } from "@/platform/db/schema";
import { notFound } from "@/platform/errors";

import type { CarryoverLink } from "../rules/carryover";
import { closeAmounts, type Side } from "../rules/settlement-close";

import { readLiveCarryovers, readLiveOffsets } from "./rebalance";
import { assertInScope, type SettlementScope } from "./settlement-scope";

/** その取引先・side の取り消していない繰越（日付 → id） */
export function readCarryoverLinks(db: Db, filter: { partnerId: string; side: Side }): Promise<CarryoverLink[]> {
  return db
    .select({
      id: carryovers.id,
      fromUnitId: carryovers.fromUnitId,
      toUnitId: carryovers.toUnitId,
      amount: carryovers.amount,
      date: carryovers.carryoverDate,
    })
    .from(carryovers)
    .where(
      and(
        eq(carryovers.partnerId, filter.partnerId),
        eq(carryovers.side, filter.side),
        eq(carryovers.cancelled, false),
      ),
    )
    .orderBy(asc(carryovers.carryoverDate), asc(carryovers.id));
}

/**
 * 今の差額 = 対象額（列の清算額・最新の相殺・取り消していない繰越）− 取り消していない充当の合計。
 * 列の difference・対象額は読まない（rebalanceScope の後は古い）
 */
export async function liveDifference(tx: Db, scope: SettlementScope, unitId: string): Promise<number> {
  assertInScope(scope, unitId);
  const [unit] = await tx
    .select({ clearingAmount: settlementUnits.clearingAmount })
    .from(settlementUnits)
    .where(eq(settlementUnits.id, unitId));
  if (!unit) throw notFound();
  const { targetAmount } = closeAmounts({
    clearingAmount: unit.clearingAmount,
    offsets: (await readLiveOffsets(tx, [unitId])).map((o) => ({ latestAmount: o.amount })),
    carryovers: await readLiveCarryovers(tx, [unitId]),
  });
  const [allocated] = await tx
    .select({ total: sql<number>`coalesce(sum(${cashAllocations.amount}), 0)::integer`.mapWith(Number) })
    .from(cashAllocations)
    .where(and(eq(cashAllocations.settlementUnitId, unitId), eq(cashAllocations.cancelled, false)));
  return targetAmount - allocated.total;
}
