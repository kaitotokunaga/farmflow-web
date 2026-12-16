// 責務: 請求／支払の削除（中身は取消: voided_at を入れ、載っていた伝票を未算入に戻し、充当を取り消し、版（voided）を足す。設計 §6.3・§4.4）。
//       締め直さず状態の列もそのまま（WinUI VoidUnit も取り消した請求／支払を計算し直さない）。入金の行は残り未充当になる
import "server-only";

import { and, eq, sql } from "drizzle-orm";

import type { Overpay } from "@/core/overpay";

import { getDb, type Db } from "@/platform/db/client";
import { cashAllocations, purchaseDocuments, salesDocuments, settlementUnits } from "@/platform/db/schema";
import { notFound } from "@/platform/errors";
import { CANCEL_MARK } from "@/platform/tx/cancel-mark";
import { runInTransaction } from "@/platform/tx/run-in-transaction";
import { appendVersion, bumpVersion } from "@/platform/tx/version";

import type { DeleteSettlementUnitInput } from "../rules/settlement-input";

import { overpayOf } from "./cash-state";
import { copyLatestSnapshot, guardCashActivity, memberOf } from "./close-settlement-unit";
import { lockDocuments, readMemberIds } from "./save-settlement-unit";
import { lockSettlementScope, readCarryoverNeighbors } from "./settlement-scope";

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
    await lockSettlementScope(tx, [input.id, ...(await readCarryoverNeighbors(tx, [input.id]))]);
    const version = await bumpVersion(tx, settlementUnits, input.id, input.version);
    const [current] = await tx.select().from(settlementUnits).where(eq(settlementUnits.id, input.id));
    if (current.voidedAt !== null) throw notFound();
    await guardCashActivity(tx, input.id, current.side);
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
    const amount = released.reduce((sum, a) => sum + a.amount, 0);
    return { overpay: amount === 0 ? null : await overpayOf(tx, unit.partnerId, unit.side, amount) };
  });
}
