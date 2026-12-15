// 責務: 交付ステータスの手の切替（設計 §6.4）。WinUI と同じく今の端数処理・税率で締め直して版を 1 つ足す（header が交付ステータスを持つ）
import "server-only";

import { and, eq, exists, isNull, sql } from "drizzle-orm";

import { getDb, type Db } from "@/platform/db/client";
import { purchaseDocuments, purchaseLines, settlementUnits } from "@/platform/db/schema";
import { BusinessError, notFound } from "@/platform/errors";
import { runInTransaction } from "@/platform/tx/run-in-transaction";
import { bumpVersion } from "@/platform/tx/version";

import { canTransition } from "../rules/delivery-status";
import { CANNOT_UNINVOICE, payableWeightBlocked, type SetDeliveryStatusInput } from "../rules/settlement-input";

import { closeSettlementUnit } from "./close-settlement-unit";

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
      throw new BusinessError("rule_violation", payableWeightBlocked("交付").fact);
    await tx.update(settlementUnits).set({ deliveryStatus: input.to }).where(eq(settlementUnits.id, input.id));
    // WinUI の切替は計算し直して保存する（SettlementUnitListPage.xaml.cs:810-813）。印字の「前」は渡さないので、計算し直しで再交付必要にはならない
    return closeSettlementUnit(tx, input.id, "updated", { version });
  });
}
