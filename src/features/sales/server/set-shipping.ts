// 責務: 出荷ステータスの切替。在庫は動かないが、変更の記録として版を 1 つ足す（保存と同じ "updated"。設計 §5.2）
import "server-only";

import { eq } from "drizzle-orm";

import { getDb, type Db } from "@/platform/db/client";
import { salesDocuments } from "@/platform/db/schema";
import { runInTransaction } from "@/platform/tx/run-in-transaction";
import { appendVersion } from "@/platform/tx/version";

import type { SetShippingInput } from "../rules/sales-input";
import { lockEditableSales, readSalesSnapshot } from "./save-sales";

export async function setShippingStatus(
  userId: string,
  input: SetShippingInput,
  db: Db = getDb(),
): Promise<{ version: number }> {
  return runInTransaction(db, userId, async (tx) => {
    const { version } = await lockEditableSales(tx, input.id, input.version);
    await tx.update(salesDocuments).set({ shippingStatus: input.status }).where(eq(salesDocuments.id, input.id));
    await appendVersion(tx, "sales", input.id, version, "updated", await readSalesSnapshot(tx, input.id));
    return { version };
  });
}
