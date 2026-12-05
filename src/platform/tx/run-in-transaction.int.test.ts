// 責務: runInTransaction の監査ユーザー・ロールバック・戻り値を実 Postgres で確かめる
import { eq } from "drizzle-orm";
import { expect, test } from "vitest";

import { units } from "@/platform/db/schema";
import { withRollback } from "@/testing/with-rollback";

import { runInTransaction } from "./run-in-transaction";

const USER = "44444444-4444-4444-8444-444444444444";

test("created_by is the user passed in", async () => {
  await withRollback(async (db) => {
    const name = `T-${crypto.randomUUID()}`;
    await runInTransaction(db, USER, (tx) => tx.insert(units).values({ name }));
    const [row] = await db.select({ createdBy: units.createdBy }).from(units).where(eq(units.name, name));
    expect(row.createdBy).toBe(USER);
  });
});

test("created_by stays null when userId is null", async () => {
  await withRollback(async (db) => {
    const name = `T-${crypto.randomUUID()}`;
    await runInTransaction(db, null, (tx) => tx.insert(units).values({ name }));
    const [row] = await db.select({ createdBy: units.createdBy }).from(units).where(eq(units.name, name));
    expect(row.createdBy).toBeNull();
  });
});

test("rolls back when fn throws", async () => {
  await withRollback(async (db) => {
    const name = `T-${crypto.randomUUID()}`;
    await expect(
      runInTransaction(db, USER, async (tx) => {
        await tx.insert(units).values({ name });
        throw new Error("boom");
      }),
    ).rejects.toThrow("boom");
    expect(await db.select().from(units).where(eq(units.name, name))).toEqual([]);
  });
});

test("returns fn result", async () => {
  await withRollback(async (db) => {
    expect(await runInTransaction(db, USER, async () => 42)).toBe(42);
  });
});
