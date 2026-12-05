// 責務: bumpVersion（楽観ロック）と appendVersion（版の追記）を実 Postgres で確かめる
import { eq } from "drizzle-orm";
import { expect, test } from "vitest";
import { z } from "zod";

import { handleAction } from "@/platform/action-result";
import { purchaseDocuments, units } from "@/platform/db/schema";
import { BusinessError } from "@/platform/errors";
import { withRollback } from "@/testing/with-rollback";

import { appendVersion, bumpVersion } from "./version";

async function seedUnit(db: Parameters<Parameters<typeof withRollback>[0]>[0]) {
  const [u] = await db
    .insert(units)
    .values({ name: `T-${crypto.randomUUID()}` })
    .returning({ id: units.id });
  return u.id;
}

test("bumpVersion returns the next version when expected matches", async () => {
  await withRollback(async (db) => {
    const id = await seedUnit(db);
    expect(await bumpVersion(db, units, id, 1)).toBe(2);
  });
});

test("bumpVersion throws conflict on a stale expected and leaves the row", async () => {
  await withRollback(async (db) => {
    const id = await seedUnit(db);
    const err = await bumpVersion(db, units, id, 5).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(BusinessError);
    expect((err as BusinessError).code).toBe("conflict");
    const [row] = await db.select({ version: units.version }).from(units).where(eq(units.id, id));
    expect(row.version).toBe(1);
  });
});

test("appending the same version twice is a unique violation that handleAction maps to conflict", async () => {
  await withRollback(async (db) => {
    const [doc] = await db
      .insert(purchaseDocuments)
      .values({
        documentNumber: `T-${crypto.randomUUID().slice(0, 8)}`,
        kind: "purchase",
        purchaseDate: "2026-12-01",
        roundingMethod: "floor",
      })
      .returning({ id: purchaseDocuments.id });
    await appendVersion(db, "purchase", doc.id, 1, "created", { a: 1 });
    // 失敗した文はトランザクションを壊すのでセーブポイントの中で試す
    const result = await handleAction(z.object({}), {}, () =>
      db.transaction((sp) => appendVersion(sp, "purchase", doc.id, 1, "updated", { a: 2 })),
    );
    expect(result).toMatchObject({ ok: false, error: { code: "conflict" } });
  });
});
