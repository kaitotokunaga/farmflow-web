// 責務: 販売の削除（中身は取消: voided_at を入れて版を足す。設計 §5.6）。取り消した販売の紐づけは行を残し、残りと在庫の計算から外れる。
// 確定した仕入の明細への紐づけがある販売は取り消せない（設計 2026-12-11 §4.3）。請求に入っていれば所属を外してから請求を締め直す（設計 2026-12-14-settlements-close §6.5）
import "server-only";

import { eq, sql } from "drizzle-orm";

import { closeSettlementUnit } from "@/features/settlements";
import { getDb, type Db } from "@/platform/db/client";
import { salesDocuments } from "@/platform/db/schema";
import { BusinessError } from "@/platform/errors";
import { runInTransaction } from "@/platform/tx/run-in-transaction";
import { appendVersion } from "@/platform/tx/version";

import { fixedAllocationMessage, type DeleteSalesInput } from "../rules/sales-input";
import { lockAllocationTargets, lockEditableSales, readSalesSnapshot, readSavedAllocations } from "./save-sales";

export async function deleteSales(userId: string, input: DeleteSalesInput, db: Db = getDb()): Promise<void> {
  await runInTransaction(db, userId, async (tx) => {
    const { version, settlementUnitId } = await lockEditableSales(tx, input.id, input.version);
    const targets = await lockAllocationTargets(
      tx,
      (await readSavedAllocations(tx, input.id)).map((a) => a.purchaseLineId),
    );
    const fixed = [...targets.values()].find((t) => t.fixed);
    if (fixed) throw new BusinessError("rule_violation", fixedAllocationMessage(fixed.documentNumber));
    await tx
      .update(salesDocuments)
      .set({ voidedAt: sql`now()`, settlementUnitId: null })
      .where(eq(salesDocuments.id, input.id));
    await appendVersion(tx, "sales", input.id, version, "voided", await readSalesSnapshot(tx, input.id));
    if (settlementUnitId) await closeSettlementUnit(tx, settlementUnitId, "reclosed");
  });
}
