// 責務: 請求／支払の削除（中身は取消: voided_at を入れ、載っていた伝票を未算入に戻し、版（voided）を足す。設計 §6.3）。締め直さない
import "server-only";

import { eq, sql } from "drizzle-orm";

import { getDb, type Db } from "@/platform/db/client";
import { purchaseDocuments, salesDocuments, settlementUnits } from "@/platform/db/schema";
import { notFound } from "@/platform/errors";
import { runInTransaction } from "@/platform/tx/run-in-transaction";
import { appendVersion, bumpVersion } from "@/platform/tx/version";

import type { DeleteSettlementUnitInput } from "../rules/settlement-input";

import { copyLatestSnapshot, guardCashActivity, memberOf } from "./close-settlement-unit";
import { lockDocuments, readMemberIds } from "./save-settlement-unit";

export async function voidSettlementUnit(
  userId: string,
  input: DeleteSettlementUnitInput,
  db: Db = getDb(),
): Promise<void> {
  await runInTransaction(db, userId, async (tx) => {
    const [found] = await tx
      .select({ side: settlementUnits.side })
      .from(settlementUnits)
      .where(eq(settlementUnits.id, input.id));
    if (!found) throw notFound();
    // 所属の伝票 → 請求／支払の順にロックする（設計 §6.8）。所属は請求／支払の保存でしか変わらず、それは版で衝突する
    await lockDocuments(tx, found.side, (await readMemberIds(tx, found.side, input.id)).sort());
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
  });
}
