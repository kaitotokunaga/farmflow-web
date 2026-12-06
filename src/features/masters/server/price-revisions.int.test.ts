// 責務: 単価表（改定の追加・日付の変更・削除・セルの保存・表の読み出し）を実 Postgres で確かめる
import { eq } from "drizzle-orm";
import { expect, test } from "vitest";

import type { Db } from "@/platform/db/client";
import { itemCategories, items, priceRevisionLines, priceRevisions, specs, units } from "@/platform/db/schema";
import type { BusinessError } from "@/platform/errors";
import { withRollback } from "@/testing/with-rollback";

import { createItem, getItem, setItemSuspended } from "./items";
import { createItemCategory } from "./item-categories";
import {
  createPriceRevision,
  getPriceTable,
  removePriceRevision,
  savePriceCells,
  updatePriceRevision,
} from "./price-revisions";

const USER = "00000000-0000-0000-0000-0000000000a1";
const ALL = { categoryId: null, includeSuspended: false } as const;

const fail = (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e: unknown) => e as BusinessError,
  );

/** 既存の改定を消して空から始める */
async function clean(db: Db) {
  await db.delete(priceRevisionLines);
  await db.delete(priceRevisions);
}

const rev = (db: Db, effectiveFrom: string, memo = "") => createPriceRevision(USER, { effectiveFrom, memo }, db);
const versionOf = async (db: Db, id: string) =>
  (await db.select().from(priceRevisions).where(eq(priceRevisions.id, id)))[0].version;

async function item(db: Db, categoryId: string, name: string) {
  const [u] = await db
    .insert(units)
    .values({ name: `単位${name}` })
    .returning({ id: units.id });
  const { id } = await createItem(USER, { name, categoryId, unitId: u.id }, db);
  return id;
}

async function category(db: Db, name: string, usesSpecs: boolean) {
  const { id } = await createItemCategory(USER, { name }, db);
  await db.update(itemCategories).set({ usesSpecs }).where(eq(itemCategories.id, id));
  return id;
}

async function specIdOf(db: Db, itemId: string, base: boolean) {
  const all = await db.select().from(specs).where(eq(specs.itemId, itemId));
  return all.find((s) => s.isBase === base)!.id;
}

test("改定を作る・同じ日付は拒む", () =>
  withRollback(async (db) => {
    await clean(db);
    await rev(db, "2026-04-01", "春");
    const e = await fail(rev(db, "2026-04-01"));
    expect(e?.fieldErrors).toEqual({ effectiveFrom: ["同じ日付の改定があります。"] });
  }));

test("日付を直す。古い版は競合。他の日付と重なれば拒む", () =>
  withRollback(async (db) => {
    await clean(db);
    const a = await rev(db, "2026-04-01");
    await rev(db, "2026-06-01");
    const v = await versionOf(db, a.id);
    await updatePriceRevision(USER, { id: a.id, version: v, effectiveFrom: "2026-05-01", memo: "直した" }, db);
    expect((await getPriceTable(ALL, db)).revisions.map((r) => [r.effectiveFrom, r.memo])).toEqual([
      ["2026-05-01", "直した"],
      ["2026-06-01", null],
    ]);
    const stale = await fail(
      updatePriceRevision(USER, { id: a.id, version: v, effectiveFrom: "2026-05-02", memo: "" }, db),
    );
    expect(stale?.code).toBe("conflict");
    const dup = await fail(
      updatePriceRevision(USER, { id: a.id, version: v + 1, effectiveFrom: "2026-06-01", memo: "" }, db),
    );
    expect(dup?.fieldErrors?.effectiveFrom).toEqual(["同じ日付の改定があります。"]);
  }));

test("一番古い改定は消せない。日付を直して入れ替わると前の一番古いものを消せる。消すと中身も消える", () =>
  withRollback(async (db) => {
    await clean(db);
    const c = await category(db, "区分D", false);
    const spec = await specIdOf(db, await item(db, c, "品D"), true);
    const a = await rev(db, "2026-01-01");
    const b = await rev(db, "2026-02-01");
    await savePriceCells(
      USER,
      { revisions: [{ id: a.id, version: 1, cells: [{ specId: spec, purchaseUnitPrice: 1, salesUnitPrice: null }] }] },
      db,
    );
    const e = await fail(removePriceRevision(USER, { id: a.id, version: await versionOf(db, a.id) }, db));
    expect([e?.code, e?.message]).toEqual(["rule_violation", "一番古い改定は消せません。"]);
    // b を一番古くする
    await updatePriceRevision(USER, { id: b.id, version: 1, effectiveFrom: "2025-01-01", memo: "" }, db);
    const stale = await fail(removePriceRevision(USER, { id: a.id, version: 1 }, db));
    expect(stale?.code).toBe("conflict");
    await removePriceRevision(USER, { id: a.id, version: await versionOf(db, a.id) }, db);
    expect((await getPriceTable(ALL, db)).revisions.map((r) => r.id)).toEqual([b.id]);
    expect(await db.select().from(priceRevisionLines).where(eq(priceRevisionLines.specId, spec))).toEqual([]);
    const oldest = await fail(removePriceRevision(USER, { id: b.id, version: await versionOf(db, b.id) }, db));
    expect([oldest?.code, oldest?.message]).toEqual(["rule_violation", "一番古い改定は消せません。"]);
  }));

test("セルの保存: 書く・片側だけ null・両方 null で行が消える・古い版は競合・別の改定は別の版", () =>
  withRollback(async (db) => {
    await clean(db);
    const c = await category(db, "区分S", false);
    const spec = await specIdOf(db, await item(db, c, "品S"), true);
    const a = await rev(db, "2026-01-01");
    const b = await rev(db, "2026-02-01");
    const cells = (p: number | null, s: number | null) => [{ specId: spec, purchaseUnitPrice: p, salesUnitPrice: s }];
    await savePriceCells(USER, { revisions: [{ id: a.id, version: 1, cells: cells(100, 150) }] }, db);
    // a だけ版が進む。b は 1 のまま保存できる
    await savePriceCells(USER, { revisions: [{ id: b.id, version: 1, cells: cells(null, 200) }] }, db);
    const row = () => getPriceTable(ALL, db).then((t) => t.rows.find((r) => r.specId === spec)!);
    expect(await row()).toMatchObject({ purchase: [100, null], sales: [150, 200] });

    const stale = await fail(savePriceCells(USER, { revisions: [{ id: a.id, version: 1, cells: cells(1, 1) }] }, db));
    expect(stale?.code).toBe("conflict");

    await savePriceCells(USER, { revisions: [{ id: a.id, version: 2, cells: cells(null, 150) }] }, db);
    expect(await row()).toMatchObject({ purchase: [null, null], sales: [150, 200] });
    await savePriceCells(USER, { revisions: [{ id: a.id, version: 3, cells: cells(null, null) }] }, db);
    expect(await row()).toMatchObject({ sales: [null, 200] });
    expect(await db.select().from(priceRevisionLines).where(eq(priceRevisionLines.revisionId, a.id))).toEqual([]);

    const noSpec = await fail(
      savePriceCells(
        USER,
        {
          revisions: [
            {
              id: b.id,
              version: 2,
              cells: [{ specId: "99999999-9999-4999-8999-999999999999", purchaseUnitPrice: 1, salesUnitPrice: 1 }],
            },
          ],
        },
        db,
      ),
    );
    expect(noSpec?.code).toBe("rule_violation");
    const noRev = await fail(
      savePriceCells(
        USER,
        { revisions: [{ id: "99999999-9999-4999-8999-999999999999", version: 1, cells: cells(1, 1) }] },
        db,
      ),
    );
    expect(noRev?.code).toBe("rule_violation");
  }));

test("表の読み出し: 裏の規格の出し分け・並び・停止中・区分の絞り込み", () =>
  withRollback(async (db) => {
    await clean(db);
    const withSpecs = await category(db, "区分あり", true);
    const plain = await category(db, "区分なし", false);
    const i1 = await item(db, withSpecs, "規格品");
    const i2 = await item(db, plain, "単品");
    const detail = (await getItem(i1, db))!;
    expect(detail.specs.length).toBe(1); // 規格1
    const visible = detail.specs[0].id;
    const base2 = await specIdOf(db, i2, true);
    const a = await rev(db, "2026-01-01");
    await savePriceCells(
      USER,
      {
        revisions: [
          {
            id: a.id,
            version: 1,
            cells: [
              { specId: visible, purchaseUnitPrice: 10, salesUnitPrice: 20 },
              { specId: base2, purchaseUnitPrice: 30, salesUnitPrice: null },
            ],
          },
        ],
      },
      db,
    );
    const mine = (t: Awaited<ReturnType<typeof getPriceTable>>) =>
      t.rows
        .filter((r) => [visible, base2].includes(r.specId))
        .map((r) => [r.itemName, r.specName, r.purchase, r.sales]);
    const t = await getPriceTable(ALL, db);
    expect(mine(t)).toEqual([
      ["規格品", "規格1", [10], [20]],
      ["単品", null, [30], [null]],
    ]);
    expect(t.categoryOptions.map((c) => c.id)).toEqual(expect.arrayContaining([withSpecs, plain]));
    expect(t.rows.some((r) => r.itemName === "規格品" && r.specName === null)).toBe(false);

    expect(mine(await getPriceTable({ categoryId: plain, includeSuspended: false }, db))).toEqual([
      ["単品", null, [30], [null]],
    ]);

    const it2 = (await getItem(i2, db))!;
    await setItemSuspended(USER, { id: i2, version: it2.version, isSuspended: true }, db);
    expect(mine(await getPriceTable(ALL, db))).toEqual([["規格品", "規格1", [10], [20]]]);
    const withSusp = await getPriceTable({ categoryId: null, includeSuspended: true }, db);
    expect(withSusp.rows.find((r) => r.specId === base2)?.isSuspended).toBe(true);
  }));

test("停止中の区分・規格は既定で隠し、includeSuspended で出す", () =>
  withRollback(async (db) => {
    await clean(db);
    const live = await category(db, "区分生", false);
    const stopped = await category(db, "区分停", false);
    const a = await specIdOf(db, await item(db, live, "品生"), true);
    const b = await specIdOf(db, await item(db, stopped, "品停"), true);
    await db.update(itemCategories).set({ isSuspended: true }).where(eq(itemCategories.id, stopped));
    const withSpecs = await category(db, "区分規格", true);
    const [s1] = (await getItem(await item(db, withSpecs, "規格品"), db))!.specs;
    await db.update(specs).set({ isSuspended: true }).where(eq(specs.id, s1.id));
    const ids = async (includeSuspended: boolean) =>
      (await getPriceTable({ categoryId: null, includeSuspended }, db)).rows
        .map((r) => r.specId)
        .filter((id) => [a, b, s1.id].includes(id));
    expect(await ids(false)).toEqual([a]);
    expect(await ids(true)).toEqual(expect.arrayContaining([a, b, s1.id]));
  }));

test("並びは名前でなく sortOrder 順（区分 → 品目 → 規格）", () =>
  withRollback(async (db) => {
    await clean(db);
    // 名前の順なら A → B だが sortOrder は B → A
    const ca = await category(db, "区分A", true);
    const cb = await category(db, "区分B", true);
    await db.update(itemCategories).set({ sortOrder: 9001 }).where(eq(itemCategories.id, ca));
    await db.update(itemCategories).set({ sortOrder: 9000 }).where(eq(itemCategories.id, cb));
    const ia1 = await item(db, ca, "品A1");
    const ia2 = await item(db, ca, "品A2");
    await item(db, cb, "品B");
    await db.update(items).set({ sortOrder: 1 }).where(eq(items.id, ia1));
    await db.update(items).set({ sortOrder: 0 }).where(eq(items.id, ia2));
    // 品A2 の規格は名前の順なら M → S だが sortOrder は S → M
    const [first] = (await getItem(ia2, db))!.specs;
    await db.update(specs).set({ name: "S", sortOrder: 1 }).where(eq(specs.id, first.id));
    await db.insert(specs).values({ itemId: ia2, name: "M", sortOrder: 2 });
    const names = (await getPriceTable(ALL, db)).rows
      .filter((r) => ["品A1", "品A2", "品B"].includes(r.itemName))
      .map((r) => `${r.itemName}/${r.specName}`);
    expect(names).toEqual(["品B/規格1", "品A2/S", "品A2/M", "品A1/規格1"]);
  }));
