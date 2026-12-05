// 責務: 種まきが何度流しても同じで、決まった ID の行があることを確かめる（globalSetup で 1 回流してある）
import { sql } from "drizzle-orm";
import { expect, test } from "vitest";

import { withRollback } from "@/testing/with-rollback";

import type { Db } from "./client";
import { seed } from "./seed";

const TABLES = [
  "units",
  "tax_categories",
  "consumption_tax_rates",
  "rounding_rules",
  "item_categories",
  "items",
  "specs",
  "partners",
];

async function counts(db: Db) {
  const out: Record<string, number> = {};
  for (const t of TABLES) {
    const r = await db.execute<{ n: number }>(sql.raw(`select count(*)::int as n from ${t}`));
    out[t] = r[0].n;
  }
  return out;
}

test("seed: 2 回流しても行数が変わらない", async () => {
  await withRollback(async (db) => {
    const before = await counts(db);
    await seed(db);
    await seed(db);
    expect(await counts(db)).toEqual(before);
  });
});

test("seed: 標準税率区分と自社取引先と諸経費がある", async () => {
  await withRollback(async (db) => {
    const one = async (q: string) => (await db.execute<{ n: number }>(sql.raw(q)))[0].n;
    expect(
      await one(
        `select count(*)::int n from tax_categories where id = '12121212-1212-1212-1212-121212121203' and name = '標準税率'`,
      ),
    ).toBe(1);
    expect(
      await one(
        `select count(*)::int n from partners where id = '00000000-0000-0000-0000-000000000001' and is_system_company`,
      ),
    ).toBe(1);
    expect(
      await one(
        `select count(*)::int n from items i join item_categories c on c.id = i.category_id where c.name = '諸経費' and c.allows_settlement_adjustment`,
      ),
    ).toBe(2);
    expect(await one(`select count(*)::int n from specs where is_base and name = '__BASE__'`)).toBe(2);
  });
});
