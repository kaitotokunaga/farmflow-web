// 責務: 請求／支払の削除（中身は取消: voided_at を入れ、載っていた伝票を未算入に戻し、充当を取り消し、版（voided）を足す。設計 §6.3・§4.4）。
//       自分は締め直さず状態の列もそのまま（WinUI VoidUnit も取り消した請求／支払を計算し直さない）。入金の行は残り未充当になる。
//       相殺・繰越（元でも先でも）は取消マークで残し、相殺の相手の成分と繰越の元・先を再充当して書き戻す（清算 4 §4.9・仮決定 10）。
//       自分が先だった繰越の元は交付を据え置き、旗は下ろさない（要精算になる。WinUI SBS:242-246）
import "server-only";

import { and, eq, or, sql } from "drizzle-orm";

import type { Overpay } from "@/core/overpay";

import { getDb, type Db } from "@/platform/db/client";
import {
  carryovers,
  cashAllocations,
  offsets,
  purchaseDocuments,
  salesDocuments,
  settlementUnits,
} from "@/platform/db/schema";
import { notFound } from "@/platform/errors";
import { CANCEL_MARK } from "@/platform/tx/cancel-mark";
import { runInTransaction } from "@/platform/tx/run-in-transaction";
import { appendVersion, bumpVersion } from "@/platform/tx/version";

import type { DeleteSettlementUnitInput } from "../rules/settlement-input";

import { overpayOf } from "./cash-state";
import { memberOf } from "./close-settlement-unit";
import { rebalanceAndWrite } from "./rebalance";
import { lockDocuments, readMemberIds } from "./save-settlement-unit";
import { lockSettlementScope } from "./settlement-scope";
import { copyLatestSnapshot } from "./unit-snapshot";

export async function voidSettlementUnit(
  userId: string,
  input: DeleteSettlementUnitInput,
  db: Db = getDb(),
): Promise<{ overpay: Overpay | null }> {
  return runInTransaction(db, userId, async (tx) => {
    const [found] = await tx
      .select({ side: settlementUnits.side })
      .from(settlementUnits)
      .where(eq(settlementUnits.id, input.id));
    if (!found) throw notFound();
    // 所属の伝票 → 請求／支払の順にロックする（設計 §6.8）。所属は請求／支払の保存でしか変わらず、それは版で衝突する
    await lockDocuments(tx, found.side, (await readMemberIds(tx, found.side, input.id)).sort());
    const scope = await lockSettlementScope(tx, [input.id], { carryoverNeighbors: true });
    const version = await bumpVersion(tx, settlementUnits, input.id, input.version);
    const [current] = await tx.select().from(settlementUnits).where(eq(settlementUnits.id, input.id));
    if (current.voidedAt !== null) throw notFound();
    const [unit] = await tx
      .update(settlementUnits)
      .set({ voidedAt: sql`now()` })
      .where(eq(settlementUnits.id, input.id))
      .returning();
    const table = unit.side === "receivable" ? salesDocuments : purchaseDocuments;
    await tx.update(table).set({ settlementUnitId: null }).where(memberOf(unit.side, input.id));
    await appendVersion(tx, "settlementUnit", input.id, version, "voided", await copyLatestSnapshot(tx, unit));
    const released = await tx
      .update(cashAllocations)
      .set(CANCEL_MARK)
      .where(and(eq(cashAllocations.settlementUnitId, input.id), eq(cashAllocations.cancelled, false)))
      .returning({ amount: cashAllocations.amount });
    await tx
      .update(offsets)
      .set(CANCEL_MARK)
      .where(
        and(
          or(eq(offsets.receivableUnitId, input.id), eq(offsets.payableUnitId, input.id)),
          eq(offsets.cancelled, false),
        ),
      );
    const cancelled = await tx
      .update(carryovers)
      .set(CANCEL_MARK)
      .where(
        and(
          or(eq(carryovers.fromUnitId, input.id), eq(carryovers.toUnitId, input.id)),
          eq(carryovers.cancelled, false),
        ),
      )
      .returning({ fromUnitId: carryovers.fromUnitId, toUnitId: carryovers.toUnitId });
    // 元でなくなった請求／支払は交付を据え置く。先（受入が減った）は額が変われば再交付必要（仮決定 10・24）
    const keepDeliveryOf = cancelled.filter((c) => c.toUnitId === input.id).map((c) => c.fromUnitId);
    await rebalanceAndWrite(tx, scope, { operatedUnitId: null, keepDeliveryOf });
    const amount = released.reduce((sum, a) => sum + a.amount, 0);
    return { overpay: amount === 0 ? null : await overpayOf(tx, unit.partnerId, unit.side, amount) };
  });
}
