// 責務: 仕入・収穫の明細の確定と確定の取り消し（fixed_at を入れる・空にして版を足す）の 1 トランザクション。設計 2026-12-11-purchase-fix-and-inbound-removal §4.1・§4.6
import "server-only";

import { and, eq, sql } from "drizzle-orm";

import { getDb, type Db } from "@/platform/db/client";
import { itemCategories, items, purchaseDocuments, purchaseLines, specs } from "@/platform/db/schema";
import { BusinessError, notFound } from "@/platform/errors";
import { runInTransaction } from "@/platform/tx/run-in-transaction";
import { appendVersion, bumpVersion } from "@/platform/tx/version";

import { FIX_PAID_MESSAGE, fixRefusal, type FixLineInput } from "../rules/line-fix";
import { VOIDED_MESSAGE } from "../rules/purchase-input";
import { readPurchaseSnapshot } from "./save-purchase";

async function setFixed(userId: string, input: FixLineInput, fixed: boolean, db: Db) {
  return runInTransaction(db, userId, async (tx) => {
    const version = await bumpVersion(tx, purchaseDocuments, input.documentId, input.version);
    const [doc] = await tx
      .select({ voidedAt: purchaseDocuments.voidedAt, settlementUnitId: purchaseDocuments.settlementUnitId })
      .from(purchaseDocuments)
      .where(eq(purchaseDocuments.id, input.documentId));
    if (doc.voidedAt !== null) throw new BusinessError("rule_violation", VOIDED_MESSAGE);
    // 明細を行ロックしてから見る（販売の保存は同じ明細を for share で待つ）
    const [line] = await tx
      .select({ quantity: purchaseLines.quantity, pricingMode: itemCategories.pricingMode })
      .from(purchaseLines)
      .innerJoin(specs, eq(specs.id, purchaseLines.specId))
      .innerJoin(items, eq(items.id, specs.itemId))
      .innerJoin(itemCategories, eq(itemCategories.id, items.categoryId))
      .where(and(eq(purchaseLines.id, input.lineId), eq(purchaseLines.documentId, input.documentId)))
      .for("update", { of: purchaseLines });
    if (!line) throw notFound();
    const paid = doc.settlementUnitId !== null;
    const refusal = fixed
      ? fixRefusal({
          weightSettlement: line.pricingMode === "weight_settlement",
          hasQuantity: line.quantity !== null,
          paid,
        })
      : paid
        ? FIX_PAID_MESSAGE
        : null;
    if (refusal) throw new BusinessError("rule_violation", refusal);
    await tx
      .update(purchaseLines)
      .set({ fixedAt: fixed ? sql`now()` : null })
      .where(eq(purchaseLines.id, input.lineId));
    await appendVersion(
      tx,
      "purchase",
      input.documentId,
      version,
      "updated",
      await readPurchaseSnapshot(tx, input.documentId),
    );
    return { id: input.documentId, version };
  });
}

export const fixPurchaseLine = (userId: string, input: FixLineInput, db: Db = getDb()) =>
  setFixed(userId, input, true, db);

export const unfixPurchaseLine = (userId: string, input: FixLineInput, db: Db = getDb()) =>
  setFixed(userId, input, false, db);
