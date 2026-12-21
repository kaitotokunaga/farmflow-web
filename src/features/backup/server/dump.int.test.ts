// withRollback は使えない（入れ子では分離レベルが効かず、別の接続から未コミットの行が見えない。設計 §7）。コミットして自分で消す
import { randomUUID } from "node:crypto";

import { eq, inArray, like, sql } from "drizzle-orm";
import { afterEach, beforeEach, expect, it } from "vitest";

import { createDb } from "@/platform/db/client";
import { backupHistory, consumptionTaxRates, itemCategories, items, taxCategories, units } from "@/platform/db/schema";
import { latestSchemaVersion } from "@/platform/db/schema-version";
import { testDatabaseUrl } from "@/testing/test-database";

import { UNCONFIRMED_MESSAGE } from "../rules/unconfirmed";
import { createDump, dumpTableNames } from "./dump";

let db: ReturnType<typeof createDb>;
const userId = randomUUID();
const tag = `ダンプ-${randomUUID()}`;
const now = new Date("2026-12-19T03:04:05.678Z");

beforeEach(() => {
  db = createDb(testDatabaseUrl());
});

afterEach(async () => {
  try {
    await db.delete(items).where(like(items.name, `${tag}%`));
    await db.delete(itemCategories).where(like(itemCategories.name, `${tag}%`));
    const taxIds = (
      await db
        .select({ id: taxCategories.id })
        .from(taxCategories)
        .where(like(taxCategories.name, `${tag}%`))
    ).map((r) => r.id);
    if (taxIds.length) {
      await db.delete(consumptionTaxRates).where(inArray(consumptionTaxRates.taxCategoryId, taxIds));
      await db.delete(taxCategories).where(inArray(taxCategories.id, taxIds));
    }
    await db.delete(units).where(like(units.name, `${tag}%`));
    await db.delete(backupHistory).where(eq(backupHistory.createdBy, userId));
  } finally {
    await db.$client.end();
  }
});

async function history() {
  return db.select().from(backupHistory).where(eq(backupHistory.createdBy, userId));
}

it("JSON として読め、形・表の一覧・数値の桁・500 行を超える表がそろい、履歴は確認待ちの失敗で入る", async () => {
  const [tax] = await db
    .insert(taxCategories)
    .values({ name: `${tag}-税` })
    .returning();
  await db
    .insert(consumptionTaxRates)
    .values({ taxCategoryId: tax.id, ratePercent: "1.50", effectiveFrom: "2026-01-01" });
  const [category] = await db
    .insert(itemCategories)
    .values({ name: `${tag}-区分`, defaultTaxCategoryId: tax.id })
    .returning();
  const manyUnits = await db
    .insert(units)
    .values(Array.from({ length: 1201 }, (_, i) => ({ name: `${tag}-${i}` })))
    .returning({ id: units.id });
  const big = "12345678901234.5678";
  await db
    .insert(items)
    .values({ categoryId: category.id, name: `${tag}-品目`, unitId: manyUnits[0].id, stockLow: big, stockMax: big });

  const { fileName, historyId, body } = createDump(db, { userId, now });
  const text = await new Response(body).text();

  expect(text).toContain(":1.50");
  expect(text).toContain(big);
  const dump = JSON.parse(text) as {
    formatVersion: number;
    schemaVersion: string;
    dumpedAt: string;
    tables: Record<string, { id: string }[]>;
  };
  expect(dump.formatVersion).toBe(2);
  expect(dump.schemaVersion).toBe(latestSchemaVersion());
  expect(dump.dumpedAt).toBe(now.toISOString());

  const pgTables = await db.execute<{ tablename: string }>(
    sql`select tablename from pg_tables where schemaname = 'public'`,
  );
  expect(Object.keys(dump.tables).sort()).toEqual(pgTables.map((r) => r.tablename).sort());

  const dumpedUnitIds = dump.tables.units.map((r) => r.id);
  expect(new Set(dumpedUnitIds).size).toBe(dumpedUnitIds.length);
  expect(manyUnits.every((u) => dumpedUnitIds.includes(u.id))).toBe(true);

  // 送り終えた直後は、画面から保存の知らせが来るまで失敗（設計 2026-12-22）
  const rows = await history();
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({
    id: historyId,
    status: "failed",
    errorMessage: UNCONFIRMED_MESSAGE,
    fileName,
    createdBy: userId,
    schemaVersion: latestSchemaVersion(),
  });
  expect(rows[0].finishedAt).not.toBeNull();
});

it("受け手が途中で切ると、読みを止めて履歴を残さない", async () => {
  const { body } = createDump(db, { userId, now });
  const reader = body.getReader();
  await reader.read();
  await reader.cancel();
  // 書き手が切られたことに気づいてトランザクションを閉じるまで待つ
  await new Promise((r) => setTimeout(r, 1000));

  expect(await history()).toHaveLength(0);
});

it("ちょうど 500 行の表は 500 行、空の表は空の配列で出る", async () => {
  const [{ n }] = await db.execute<{ n: number }>(sql`select count(*)::int as n from units`);
  expect(n).toBeLessThanOrEqual(500);
  if (n < 500) await db.insert(units).values(Array.from({ length: 500 - n }, (_, i) => ({ name: `${tag}-${i}` })));
  // テスト用 DB で空の表を 1 つ選ぶ（表を作らずに空の表の読みを確かめる）
  let empty: string | undefined;
  for (const name of dumpTableNames()) {
    const [{ c }] = await db.execute<{ c: number }>(sql`select count(*)::int as c from ${sql.identifier(name)}`);
    if (c === 0) {
      empty = name;
      break;
    }
  }
  expect(empty).toBeDefined();

  const { body } = createDump(db, { userId, now }, ["units", empty!]);
  const dump = JSON.parse(await new Response(body).text()) as { tables: Record<string, { id: string }[]> };
  expect(dump.tables.units).toHaveLength(500);
  expect(new Set(dump.tables.units.map((r) => r.id)).size).toBe(500);
  expect(dump.tables[empty!]).toEqual([]);
});

it("読みの途中で失敗すると、閉じていない JSON で流れが終わり、履歴に失敗と文が残る", async () => {
  const { body } = createDump(db, { userId, now }, ["units", "no_such_table"]);
  const text = await new Response(body).text();
  expect(() => JSON.parse(text)).toThrow();

  const rows = await history();
  expect(rows).toHaveLength(1);
  expect(rows[0].status).toBe("failed");
  expect(rows[0].errorMessage).toBeTruthy();
  expect(rows[0].errorMessage).not.toBe(UNCONFIRMED_MESSAGE);
});
