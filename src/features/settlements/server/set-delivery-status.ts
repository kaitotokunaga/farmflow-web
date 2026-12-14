// 責務: 交付ステータスの手の切替（設計 §6.4）。版を 1 つ足す（header が交付ステータスを持つ）。締め直さず、金額の列は書かない
import "server-only";

import { and, eq, exists, isNull, sql } from "drizzle-orm";

import { getDb, type Db } from "@/platform/db/client";
import { purchaseDocuments, purchaseLines, settlementUnits } from "@/platform/db/schema";
import { BusinessError, notFound } from "@/platform/errors";
import { runInTransaction } from "@/platform/tx/run-in-transaction";
import { appendVersion, bumpVersion } from "@/platform/tx/version";

import { canTransition } from "../rules/delivery-status";
import { CANNOT_UNINVOICE, PAYABLE_WEIGHT_BLOCKED, type SetDeliveryStatusInput } from "../rules/settlement-input";

import { copyLatestSnapshot } from "./close-settlement-unit";

/** 所属の仕入に清算重量が未確定（金額 null）の明細があるか */
async function hasUnconfirmedLine(tx: Db, unitId: string): Promise<boolean> {
  const [row] = await tx
    .select({ id: purchaseDocuments.id })
    .from(purchaseDocuments)
    .where(
      and(
        eq(purchaseDocuments.settlementUnitId, unitId),
        eq(purchaseDocuments.kind, "purchase"),
        exists(
          tx
            .select({ one: sql`1` })
            .from(purchaseLines)
            .where(and(eq(purchaseLines.documentId, purchaseDocuments.id), isNull(purchaseLines.lineAmount))),
        ),
      ),
    )
    .limit(1);
  return row !== undefined;
}

export async function setDeliveryStatus(
  userId: string,
  input: SetDeliveryStatusInput,
  db: Db = getDb(),
): Promise<{ version: number }> {
  return runInTransaction(db, userId, async (tx) => {
    const version = await bumpVersion(tx, settlementUnits, input.id, input.version);
    const [current] = await tx.select().from(settlementUnits).where(eq(settlementUnits.id, input.id));
    if (current.voidedAt !== null) throw notFound();
    if (!canTransition(current.deliveryStatus, input.to))
      throw new BusinessError("rule_violation", CANNOT_UNINVOICE.fact);
    if (input.to === "delivered" && current.side === "payable" && (await hasUnconfirmedLine(tx, input.id)))
      throw new BusinessError("rule_violation", PAYABLE_WEIGHT_BLOCKED.fact);
    const [unit] = await tx
      .update(settlementUnits)
      .set({ deliveryStatus: input.to })
      .where(eq(settlementUnits.id, input.id))
      .returning();
    await appendVersion(tx, "settlementUnit", input.id, version, "updated", await copyLatestSnapshot(tx, unit));
    return { version };
  });
}
