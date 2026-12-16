// 責務: 相殺の再充当とその書き戻し（設計 §5.3）。成分の相殺を rebalanceOffsets で「取れるだけ」に揃えて世代を積み（rebalanceScope）、
//       相殺合計・繰越の変わった請求／支払を税を計算し直さずに締め直す（writeCounterpartClose。相手の書き戻しはここだけ）。
//       締め直す 1 件が無い操作（削除・相殺の選択と取消・入出金の取消と修正）は rebalanceAndWrite。請求／支払の行はトークンに入ったものだけ書く
import "server-only";

import { and, asc, desc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

import type { Overpay } from "@/core/overpay";
import type { Db } from "@/platform/db/client";
import {
  carryovers,
  cashAllocations,
  offsetAmounts,
  offsetGenerations,
  offsets,
  settlementUnitVersions,
  settlementUnits,
} from "@/platform/db/schema";
import { notFound } from "@/platform/errors";
import { appendVersion } from "@/platform/tx/version";

import { deliveryAfterClose } from "../rules/delivery-status";
import { offsetCapacity, rebalanceOffsets } from "../rules/offsets";
import { settlementVersionSnapshot, type SettlementVersionSnapshot } from "../rules/version-snapshot";

import { hasUnconfirmedLine, readUnitAllocations, settleUnitCash, writeSettlementState } from "./cash-state";
import { assertInScope, lockAllocatedEntries, type SettlementScope } from "./settlement-scope";

type UnitRow = typeof settlementUnits.$inferSelect;

/** 版の header（今の行から） */
export const headerOf = (u: UnitRow): SettlementVersionSnapshot["header"] => ({
  unitNumber: u.unitNumber,
  side: u.side,
  partnerId: u.partnerId,
  name: u.name,
  issueDate: u.issueDate,
  transferDueDate: u.transferDueDate,
  sealChoice: u.sealChoice,
  deliveryStatus: u.deliveryStatus,
  memo: u.memo,
  internalMemo: u.internalMemo,
});

/** 最新の版の snapshot を写し、header だけ今の行で差し替える（削除・相手の締め直し。WinUI の取消も締め直さず最新の金額を写す） */
export async function copyLatestSnapshot(tx: Db, unit: UnitRow): Promise<SettlementVersionSnapshot> {
  const [latest] = await tx
    .select({ snapshot: settlementUnitVersions.snapshot })
    .from(settlementUnitVersions)
    .where(eq(settlementUnitVersions.unitId, unit.id))
    .orderBy(desc(settlementUnitVersions.version))
    .limit(1);
  if (!latest) throw notFound();
  return settlementVersionSnapshot.parse({ ...(latest.snapshot as object), header: headerOf(unit) });
}

const receivableUnits = alias(settlementUnits, "receivable_units");
const payableUnits = alias(settlementUnits, "payable_units");

/** 取り消していない相殺（両側とも削除していない）のうち unitIds のどれかに触れるもの。額・日付・メモは最新の世代。並びは (日付, id) */
export function readLiveOffsets(db: Db, unitIds: readonly string[]) {
  return db
    .select({
      offsetId: offsets.id,
      receivableUnitId: offsets.receivableUnitId,
      payableUnitId: offsets.payableUnitId,
      generation: offsetAmounts.generation,
      amount: offsetAmounts.amount,
      offsetDate: offsetAmounts.offsetDate,
      memo: offsetAmounts.memo,
    })
    .from(offsets)
    .innerJoin(offsetAmounts, eq(offsetAmounts.offsetId, offsets.id))
    .innerJoin(receivableUnits, eq(receivableUnits.id, offsets.receivableUnitId))
    .innerJoin(payableUnits, eq(payableUnits.id, offsets.payableUnitId))
    .where(
      and(
        eq(offsets.cancelled, false),
        isNull(receivableUnits.voidedAt),
        isNull(payableUnits.voidedAt),
        or(inArray(offsets.receivableUnitId, [...unitIds]), inArray(offsets.payableUnitId, [...unitIds])),
      ),
    )
    .orderBy(asc(offsetAmounts.offsetDate), asc(offsets.id));
}

/** 取り消していない繰越を unitIds のそれぞれから見た向きで（受入 in・払出 out） */
export async function readLiveCarryovers(
  db: Db,
  unitIds: readonly string[],
): Promise<{ unitId: string; amount: number; direction: "in" | "out" }[]> {
  const rows = await db
    .select({ fromUnitId: carryovers.fromUnitId, toUnitId: carryovers.toUnitId, amount: carryovers.amount })
    .from(carryovers)
    .where(
      and(
        eq(carryovers.cancelled, false),
        or(inArray(carryovers.fromUnitId, [...unitIds]), inArray(carryovers.toUnitId, [...unitIds])),
      ),
    );
  return rows.flatMap((c) => [
    ...(unitIds.includes(c.toUnitId) ? [{ unitId: c.toUnitId, amount: c.amount, direction: "in" as const }] : []),
    ...(unitIds.includes(c.fromUnitId) ? [{ unitId: c.fromUnitId, amount: c.amount, direction: "out" as const }] : []),
  ]);
}

const carryoverOf = (rows: Awaited<ReturnType<typeof readLiveCarryovers>>, unitId: string) =>
  rows.filter((c) => c.unitId === unitId).reduce((sum, c) => sum + (c.direction === "in" ? c.amount : -c.amount), 0);

/**
 * 成分（トークン）の相殺を再充当する。相殺上限は 列の清算額（override の 1 件だけはその値）・取り消していない繰越・取り消していない充当の合計。
 * 額の変わった相殺に世代を積み（日付・メモは前の世代のまま）、相殺合計か繰越が列と違う（削除していない）請求／支払の id を返す
 */
export async function rebalanceScope(
  tx: Db,
  scope: SettlementScope,
  override?: { unitId: string; clearingAmount: number },
): Promise<Set<string>> {
  const ids = scope.unitIds;
  if (ids.length === 0) return new Set();
  const units = await tx
    .select({
      id: settlementUnits.id,
      clearingAmount: settlementUnits.clearingAmount,
      offsetAmount: settlementUnits.offsetAmount,
      carryoverAmount: settlementUnits.carryoverAmount,
      voidedAt: settlementUnits.voidedAt,
    })
    .from(settlementUnits)
    .where(inArray(settlementUnits.id, [...ids]));
  const live = await readLiveOffsets(tx, ids);
  // 成分の外に触れる相殺があれば、上限 0 として黙って減らしてしまう
  for (const o of live) [o.receivableUnitId, o.payableUnitId].forEach((id) => assertInScope(scope, id));
  const carry = await readLiveCarryovers(tx, ids);
  const allocated = new Map(
    (
      await tx
        .select({
          unitId: cashAllocations.settlementUnitId,
          total: sql<number>`sum(${cashAllocations.amount})::integer`.mapWith(Number),
        })
        .from(cashAllocations)
        .where(and(inArray(cashAllocations.settlementUnitId, [...ids]), eq(cashAllocations.cancelled, false)))
        .groupBy(cashAllocations.settlementUnitId)
    ).map((a) => [a.unitId, a.total]),
  );
  const capacity = new Map(
    units.map((u) => [
      u.id,
      offsetCapacity({
        clearingAmount: u.id === override?.unitId ? override.clearingAmount : u.clearingAmount,
        carryover: carryoverOf(carry, u.id),
        allocatedTotal: allocated.get(u.id) ?? 0,
      }),
    ]),
  );

  const changes = rebalanceOffsets({
    capacity,
    offsets: live.map((o) => ({
      id: o.offsetId,
      receivableId: o.receivableUnitId,
      payableId: o.payableUnitId,
      amount: o.amount,
      date: o.offsetDate,
    })),
  });
  const next = new Map(changes.map((c) => [c.id, c.next]));
  if (changes.length > 0) {
    await tx.insert(offsetGenerations).values(
      live
        .filter((o) => next.has(o.offsetId))
        .map((o) => ({
          offsetId: o.offsetId,
          generation: o.generation + 1,
          amount: next.get(o.offsetId)!,
          offsetDate: o.offsetDate,
          memo: o.memo,
        })),
    );
  }

  const offsetSum = (unitId: string) =>
    live
      .filter((o) => o.receivableUnitId === unitId || o.payableUnitId === unitId)
      .reduce((sum, o) => sum + (next.get(o.offsetId) ?? o.amount), 0);
  return new Set(
    units
      .filter(
        (u) =>
          u.voidedAt === null && (offsetSum(u.id) !== u.offsetAmount || carryoverOf(carry, u.id) !== u.carryoverAmount),
      )
      .map((u) => u.id),
  );
}

/**
 * 相手の締め直し（税を計算し直さない）: version + 1 → 最新の相殺・繰越で 相殺額・繰越額・対象額（= 列の清算額 − 相殺 + 繰越）の列
 * → settleUnitCash → 交付済で 3 つの額のどれかが変わったら再交付必要 → 最新の版を写して額・相殺・header を差し替えた版（reclosed）。
 * 入金の行は呼び手が先に lockAllocatedEntries でロックしておく
 */
export async function writeCounterpartClose(
  tx: Db,
  scope: SettlementScope,
  unitId: string,
  opts: { clearSettledIfNoCash?: boolean } = {},
): Promise<{ version: number; overpay: Overpay | null }> {
  assertInScope(scope, unitId);
  const [unit] = await tx
    .update(settlementUnits)
    .set({ version: sql`${settlementUnits.version} + 1` })
    .where(eq(settlementUnits.id, unitId))
    .returning();
  if (!unit) throw notFound();
  const own = await readLiveOffsets(tx, [unitId]);
  const offsetAmount = own.reduce((sum, o) => sum + o.amount, 0);
  const carryoverAmount = carryoverOf(await readLiveCarryovers(tx, [unitId]), unitId);
  const targetAmount = unit.clearingAmount - offsetAmount + carryoverAmount;
  const amountsChanged =
    offsetAmount !== unit.offsetAmount ||
    carryoverAmount !== unit.carryoverAmount ||
    targetAmount !== unit.targetAmount;
  await tx
    .update(settlementUnits)
    .set({ offsetAmount, carryoverAmount, targetAmount })
    .where(eq(settlementUnits.id, unitId));

  let hasBeenFullySettled = unit.hasBeenFullySettled;
  if (opts.clearSettledIfNoCash && hasBeenFullySettled) {
    const allocations = await readUnitAllocations(tx, unitId);
    if (allocations.reduce((sum, a) => sum + a.amount, 0) === 0) hasBeenFullySettled = false;
  }
  const { state, overpay } = await settleUnitCash(
    tx,
    scope,
    { ...unit, hasBeenFullySettled },
    { targetAmount, amountUnconfirmed: await hasUnconfirmedLine(tx, unitId) },
  );

  const deliveryStatus = deliveryAfterClose(unit.deliveryStatus, {
    reclosedByDocument: false,
    printChanged: amountsChanged,
    resetsDelivery: state.resetsDelivery,
  });
  if (deliveryStatus !== unit.deliveryStatus) {
    await tx.update(settlementUnits).set({ deliveryStatus }).where(eq(settlementUnits.id, unitId));
  }

  const latest = await copyLatestSnapshot(tx, { ...unit, deliveryStatus });
  const snapshot = settlementVersionSnapshot.parse({
    ...latest,
    amounts: { ...latest.amounts, offsetAmount, carryoverAmount, targetAmount },
    // 入力がそろわない旧の版（中身を持たない）には offsets を足さない
    ...(latest.offsets === undefined ? {} : { offsets: own.map((o) => ({ offsetId: o.offsetId, amount: o.amount })) }),
  });
  await appendVersion(tx, "settlementUnit", unitId, unit.version, "reclosed", snapshot);
  return { version: unit.version, overpay };
}

/**
 * 締め直す 1 件の無い操作の書き戻し: 入金の先取り → 成分の再充当 → 相殺合計・繰越の変わった請求／支払は writeCounterpartClose、
 * ほかは状態だけ（writeSettlementState。version・版は触らない）。削除した請求／支払は飛ばす。
 * 返すのは操作した 1 件の今の version と、その 1 件の超過だけ（相手の超過外しは知らせない）
 */
export async function rebalanceAndWrite(
  tx: Db,
  scope: SettlementScope,
  opts: { operatedUnitId: string | null; clearSettledIfNoCash?: readonly string[] },
): Promise<{ version: number | null; overpay: Overpay | null }> {
  await lockAllocatedEntries(tx, scope);
  const changed = await rebalanceScope(tx, scope);
  const live =
    scope.unitIds.length === 0
      ? []
      : await tx
          .select({ id: settlementUnits.id })
          .from(settlementUnits)
          .where(and(inArray(settlementUnits.id, [...scope.unitIds]), isNull(settlementUnits.voidedAt)))
          .orderBy(asc(settlementUnits.id));
  let overpay: Overpay | null = null;
  for (const { id } of live) {
    const o = { clearSettledIfNoCash: opts.clearSettledIfNoCash?.includes(id) ?? false };
    const r = changed.has(id)
      ? await writeCounterpartClose(tx, scope, id, o)
      : await writeSettlementState(tx, scope, id, o);
    if (id === opts.operatedUnitId) overpay = r.overpay;
  }
  if (opts.operatedUnitId === null) return { version: null, overpay };
  const [row] = await tx
    .select({ version: settlementUnits.version })
    .from(settlementUnits)
    .where(eq(settlementUnits.id, opts.operatedUnitId));
  if (!row) throw notFound();
  return { version: row.version, overpay };
}
