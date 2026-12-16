// 責務: 繰越の読み取り（readCarryoverLinks・詳細のカードの行・取込の候補）と、再充当の後の実際の差額（liveDifference。計画で決めたこと 2・18）。
//       書き込みは持たない（繰越の取込・削除のユースケースが書く）
import "server-only";

import { and, asc, eq, isNull, lt, ne, or, sql } from "drizzle-orm";

import type { DateOnly } from "@/core/primitives";
import type { Db } from "@/platform/db/client";
import { carryovers, cashAllocations, settlementUnits } from "@/platform/db/schema";
import { notFound } from "@/platform/errors";

import { isCarryoverCandidate, type CarryoverLink } from "../rules/carryover";
import { closeAmounts, type Side } from "../rules/settlement-close";

import { unconfirmedUnitIds } from "./cash-state";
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

/** 繰越情報のカードの 1 行（取り消していない繰越）。in は受入で相手は元、out は送出で相手は先 */
export type CarryoverCardRow = {
  id: string;
  direction: "in" | "out";
  counterpartId: string;
  counterpartNumber: string;
  counterpartName: string;
  amount: number;
  date: DateOnly;
};

/** 取込の候補（difference は列の差額） */
export type CarryoverCandidate = { unitId: string; unitNumber: string; name: string; difference: number };

/** その請求／支払に触れる取り消していない繰越（日付 → id。SBS:702-717）。相手は外部キーがあるので必ず読める */
export async function readCarryoverRows(db: Db, unitId: string): Promise<CarryoverCardRow[]> {
  const rows = await db
    .select({
      id: carryovers.id,
      fromUnitId: carryovers.fromUnitId,
      amount: carryovers.amount,
      date: carryovers.carryoverDate,
      counterpartId: settlementUnits.id,
      counterpartNumber: settlementUnits.unitNumber,
      counterpartName: settlementUnits.name,
    })
    .from(carryovers)
    .innerJoin(
      settlementUnits,
      sql`${settlementUnits.id} = CASE WHEN ${carryovers.fromUnitId} = ${unitId} THEN ${carryovers.toUnitId} ELSE ${carryovers.fromUnitId} END`,
    )
    .where(and(eq(carryovers.cancelled, false), or(eq(carryovers.fromUnitId, unitId), eq(carryovers.toUnitId, unitId))))
    .orderBy(asc(carryovers.carryoverDate), asc(carryovers.id));
  return rows.map(({ fromUnitId, ...r }) => ({ ...r, direction: fromUnitId === unitId ? "out" : "in" }));
}

/** 先 to に取り込める元（isCarryoverCandidate を列の差額で）。発行日 → 番号（Ordinal） */
export async function readCarryoverCandidates(
  db: Db,
  to: { id: string; side: Side; partnerId: string; issueDate: DateOnly },
): Promise<CarryoverCandidate[]> {
  const units = await db
    .select({
      id: settlementUnits.id,
      unitNumber: settlementUnits.unitNumber,
      name: settlementUnits.name,
      issueDate: settlementUnits.issueDate,
      difference: settlementUnits.difference,
    })
    .from(settlementUnits)
    .where(
      and(
        eq(settlementUnits.partnerId, to.partnerId),
        eq(settlementUnits.side, to.side),
        isNull(settlementUnits.voidedAt),
        ne(settlementUnits.id, to.id),
        lt(settlementUnits.issueDate, to.issueDate),
      ),
    )
    .orderBy(asc(settlementUnits.issueDate), sql`${settlementUnits.unitNumber} COLLATE "C"`);
  if (units.length === 0) return [];
  const [links, unconfirmed] = await Promise.all([
    readCarryoverLinks(db, { partnerId: to.partnerId, side: to.side }),
    to.side === "payable"
      ? unconfirmedUnitIds(
          db,
          units.map((u) => u.id),
        )
      : new Set<string>(),
  ]);
  return units
    .filter((u) =>
      isCarryoverCandidate(
        to,
        { ...u, side: to.side, partnerId: to.partnerId, voided: false, amountUnconfirmed: unconfirmed.has(u.id) },
        links,
      ),
    )
    .map((u) => ({ unitId: u.id, unitNumber: u.unitNumber, name: u.name, difference: u.difference }));
}
