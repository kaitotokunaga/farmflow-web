// 責務: 仕入の削除（中身は取消: voided_at を入れて版を足す。設計 §4.5）
import "server-only";

import { eq, sql } from "drizzle-orm";

import { getDb, type Db } from "@/platform/db/client";
import { purchaseDocuments } from "@/platform/db/schema";
import { runInTransaction } from "@/platform/tx/run-in-transaction";
import { appendVersion } from "@/platform/tx/version";

import type { DeletePurchaseInput } from "../rules/purchase-input";
import { lockEditablePurchase, readPurchaseSnapshot } from "./save-purchase";

export async function deletePurchase(userId: string, input: DeletePurchaseInput, db: Db = getDb()): Promise<void> {
  await runInTransaction(db, userId, async (tx) => {
    const { version } = await lockEditablePurchase(tx, input.id, input.version);
    await tx
      .update(purchaseDocuments)
      .set({ voidedAt: sql`now()` })
      .where(eq(purchaseDocuments.id, input.id));
    await appendVersion(tx, "purchase", input.id, version, "voided", await readPurchaseSnapshot(tx, input.id));
  });
}
