// 責務: ユースケースの 1 トランザクションの枠。操作した人を set_audit() に渡す（設計 §3.5）
import "server-only";

import { sql } from "drizzle-orm";

import type { Db } from "@/platform/db/client";

/** userId は監査列（created_by / updated_by）になる。人でない処理は null */
export async function runInTransaction<T>(db: Db, userId: string | null, fn: (tx: Db) => Promise<T>): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select set_config('app.user_id', ${userId ?? ""}, true)`);
    return fn(tx);
  });
}
