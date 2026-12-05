// 責務: 採番の連番と並行を実 Postgres で確かめる
import { and, eq } from "drizzle-orm";
import { expect, test } from "vitest";

import { createDb } from "@/platform/db/client";
import { numberSequences } from "@/platform/db/schema";
import { testDatabaseUrl } from "@/testing/test-database";
import { withRollback } from "@/testing/with-rollback";

import { allocateSequence } from "./number-sequence";
import { runInTransaction } from "./run-in-transaction";

test("starts at 1 and increments", async () => {
  await withRollback(async (db) => {
    expect(await allocateSequence(db, "purchase", "202612")).toBe(1);
    expect(await allocateSequence(db, "purchase", "202612")).toBe(2);
    expect(await allocateSequence(db, "purchase", "202612")).toBe(3);
  });
});

test("concurrent allocations never collide", async () => {
  const url = testDatabaseUrl();
  const a = createDb(url);
  const b = createDb(url);
  const alloc = (db: typeof a) =>
    Promise.all(
      Array.from({ length: 10 }, () => runInTransaction(db, null, (tx) => allocateSequence(tx, "invoice", "209912"))),
    );
  try {
    const got = (await Promise.all([alloc(a), alloc(b)])).flat().sort((x, y) => x - y);
    expect(got).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
  } finally {
    await a
      .delete(numberSequences)
      .where(and(eq(numberSequences.scope, "invoice"), eq(numberSequences.period, "209912")));
    await Promise.all([a.$client.end(), b.$client.end()]);
  }
});
