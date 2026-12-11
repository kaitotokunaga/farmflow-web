// 責務: 仕入・収穫の削除（中身は取消: voided_at を入れて版を足す。設計 §4.5）。種別が違う ID は見つからない扱い
import "server-only";

import { eq, sql } from "drizzle-orm";

import { getDb, type Db } from "@/platform/db/client";
import { purchaseDocuments } from "@/platform/db/schema";
import { BusinessError } from "@/platform/errors";
import { runInTransaction } from "@/platform/tx/run-in-transaction";
import { appendVersion } from "@/platform/tx/version";

import { fixedLineMessage } from "../rules/line-fix";
import type { DeletePurchaseInput } from "../rules/purchase-input";
import { guardAllocatedDocument, lockDocumentLines } from "./line-allocations";
import { lockEditablePurchase, readPurchaseSnapshot } from "./save-purchase";

async function voidDocument(kind: "purchase" | "harvest", userId: string, input: DeletePurchaseInput, db: Db) {
  await runInTransaction(db, userId, async (tx) => {
    const { version } = await lockEditablePurchase(tx, input.id, input.version, kind);
    const lines = await lockDocumentLines(tx, input.id);
    const fixed = lines.filter((l) => l.fixedAt !== null).sort((a, b) => a.lineNo - b.lineNo)[0];
    if (fixed) throw new BusinessError("rule_violation", fixedLineMessage(fixed.lineNo, "仕入を削除できません"));
    await guardAllocatedDocument(
      tx,
      lines.map((l) => l.id),
    );
    await tx
      .update(purchaseDocuments)
      .set({ voidedAt: sql`now()` })
      .where(eq(purchaseDocuments.id, input.id));
    await appendVersion(tx, "purchase", input.id, version, "voided", await readPurchaseSnapshot(tx, input.id));
  });
}

export const deletePurchase = (userId: string, input: DeletePurchaseInput, db: Db = getDb()): Promise<void> =>
  voidDocument("purchase", userId, input, db);

export const deleteHarvest = (userId: string, input: DeletePurchaseInput, db: Db = getDb()): Promise<void> =>
  voidDocument("harvest", userId, input, db);
