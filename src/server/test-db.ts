// 責務: 結合テスト用。手元の DB（TEST_DATABASE_URL）でトランザクションを開き、最後に必ずロールバックする
import { TransactionRollbackError } from "drizzle-orm";

import { createDb, type Db } from "@/db/client";

class Rollback extends Error {}

export async function withRollback(fn: (db: Db) => Promise<void>): Promise<void> {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) throw new Error("TEST_DATABASE_URL が無い");
  const db = createDb(url);
  try {
    await db.transaction(async (tx) => {
      await fn(tx);
      throw new Rollback();
    });
  } catch (e) {
    if (!(e instanceof Rollback) && !(e instanceof TransactionRollbackError)) throw e;
  } finally {
    await db.$client.end();
  }
}
