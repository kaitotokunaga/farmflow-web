// 責務: 品目と規格の読み書きを実 Postgres で確かめる（WinUI 版 docker の DB。ロールバックで後片付け）
import { and, asc, eq } from "drizzle-orm";
import { expect, test } from "vitest";

import type { Db } from "@/platform/db/client";
import { itemCategories, items, priceRevisionLines, priceRevisions, specs, units } from "@/platform/db/schema";
import { CONFLICT_MESSAGE } from "@/platform/errors";
import { withRollback } from "@/testing/with-rollback";

import { StockThresholdInput, type UpdateItemInput } from "../rules/item-input";
import { createItem, getItem, reorderSpecs, setStockThreshold, updateItem } from "./items";
import { createItemCategory, updateItemCategory } from "./item-categories";

const USER = "00000000-0000-0000-0000-0000000000a1";
const REDUCED = "12121212-1212-1212-1212-121212121202";

async function category(db: Db, name: string, flags: { usesSpecs: boolean; tracksInventory: boolean }) {
  const { id } = await createItemCategory(USER, { name }, db);
  await db.update(itemCategories).set(flags).where(eq(itemCategories.id, id));
  return id;
}

async function unit(db: Db) {
  const [u] = await db.insert(units).values({ name: "単位T" }).returning({ id: units.id });
  return u.id;
}

const specsOf = (db: Db, itemId: string) =>
  db.select().from(specs).where(eq(specs.itemId, itemId)).orderBy(asc(specs.sortOrder), asc(specs.name));

const row = (name: string, extra: Partial<UpdateItemInput["specs"][number]> = {}) => ({
  name,
  memo: "",
  isSuspended: false,
  stockLow: null,
  stockMax: null,
  ...extra,
});

async function setup(db: Db, flags = { usesSpecs: true, tracksInventory: true }) {
  const categoryId = await category(db, "区分T", flags);
  const unitId = await unit(db);
  const { id } = await createItem(USER, { name: "品目T", categoryId, unitId }, db);
  const d = (await getItem(id, db))!;
  const input = (patch: Partial<UpdateItemInput> = {}): UpdateItemInput => ({
    id,
    version: d.version,
    name: "品目T",
    categoryId,
    unitId,
    memo: "",
    specs: [],
    stockLow: null,
    stockMax: null,
    ...patch,
  });
  const first = d.specs[0]?.id;
  return { id, categoryId, unitId, input, first };
}

test("作成: 規格 ON はベースと「規格1」、OFF はベースだけ", async () => {
  await withRollback(async (db) => {
    const on = await setup(db);
    expect((await specsOf(db, on.id)).map((s) => [s.name, s.isBase])).toEqual([
      ["__BASE__", true],
      ["規格1", false],
    ]);
  });
  await withRollback(async (db) => {
    const off = await setup(db, { usesSpecs: false, tracksInventory: false });
    expect((await specsOf(db, off.id)).map((s) => s.name)).toEqual(["__BASE__"]);
  });
});

/** ベース規格に改定の中身（単価）を 1 件つける。改定は日付の一意があるので毎回別の日付 */
async function givePrices(db: Db, specId: string, purchase: number | null, sales: number | null) {
  const [r] = await db
    .insert(priceRevisions)
    .values({ effectiveFrom: "2001-02-03" })
    .onConflictDoUpdate({ target: priceRevisions.effectiveFrom, set: { memo: "x" } })
    .returning({ id: priceRevisions.id });
  await db
    .insert(priceRevisionLines)
    .values({ revisionId: r.id, specId, purchaseUnitPrice: purchase, salesUnitPrice: sales });
}

const linesOf = (db: Db, specId: string) =>
  db
    .select({ p: priceRevisionLines.purchaseUnitPrice, s: priceRevisionLines.salesUnitPrice })
    .from(priceRevisionLines)
    .where(eq(priceRevisionLines.specId, specId));

test("区分を規格 ON へ移して保存すると「規格1」ができ、単価（改定の中身）はベースから写る", async () => {
  await withRollback(async (db) => {
    const off = await setup(db, { usesSpecs: false, tracksInventory: false });
    const base = (await specsOf(db, off.id))[0];
    await givePrices(db, base.id, 30, null);
    const on = await category(db, "区分ON", { usesSpecs: true, tracksInventory: false });
    const d = (await getItem(off.id, db))!;
    await updateItem(USER, off.input({ version: d.version, categoryId: on }), db);
    const all = await specsOf(db, off.id);
    expect(all.map((s) => [s.name, s.sortOrder])).toEqual([
      ["__BASE__", 0],
      ["規格1", 1],
    ]);
    expect(await linesOf(db, all[1].id)).toEqual([{ p: 30, s: null }]);
  });
});

test("規格 ON: 2 件で並び 1・2、同名は誤り、別の品目の規格 id は拒む、古い version は競合", async () => {
  await withRollback(async (db) => {
    const a = await setup(db);
    await updateItem(USER, a.input({ specs: [row("大", { id: a.first }), row("小")] }), db);
    const d = (await getItem(a.id, db))!;
    expect(d.specs.map((s) => s.name)).toEqual(["大", "小"]);
    expect((await specsOf(db, a.id)).filter((s) => !s.isBase).map((s) => s.sortOrder)).toEqual([1, 2]);

    await expect(updateItem(USER, a.input({ version: 1 }), db)).rejects.toMatchObject({ code: "conflict" });
  });
});

test("同名の規格は fieldErrors specs、別の品目の規格は拒む", async () => {
  await withRollback(async (db) => {
    const a = await setup(db);
    await expect(updateItem(USER, a.input({ specs: [row("大"), row("大")] }), db)).rejects.toMatchObject({
      fieldErrors: { specs: ["同じ名前の規格があります"] },
    });
  });
  await withRollback(async (db) => {
    const a = await setup(db);
    const foreign = { id: a.first };
    const b = await createItem(USER, { name: "品目U", categoryId: a.categoryId, unitId: a.unitId }, db);
    const bd = (await getItem(b.id, db))!;
    await expect(
      updateItem(USER, { ...a.input({ id: b.id, version: bd.version }), specs: [row("x", { id: foreign.id })] }, db),
    ).rejects.toMatchObject({ code: "rule_violation", message: "その行は見つかりません。開き直してください" });
  });
});

test("規格 OFF の区分では規格の行に触らない", async () => {
  await withRollback(async (db) => {
    const a = await setup(db, { usesSpecs: false, tracksInventory: false });
    await updateItem(USER, a.input({ specs: [row("無視")] }), db);
    expect((await specsOf(db, a.id)).map((s) => s.name)).toEqual(["__BASE__"]);
  });
});

test("在庫を扱わない区分では閾値が変わらず、扱う区分では保存される", async () => {
  await withRollback(async (db) => {
    const a = await setup(db, { usesSpecs: false, tracksInventory: true });
    await updateItem(USER, a.input({ stockLow: "1", stockMax: "5" }), db);
    expect(await getItem(a.id, db)).toMatchObject({ stockLow: "1.0000", stockMax: "5.0000" });
    await db.update(itemCategories).set({ tracksInventory: false }).where(eq(itemCategories.id, a.categoryId));
    const d = (await getItem(a.id, db))!;
    await updateItem(USER, a.input({ version: d.version, stockLow: "2", stockMax: "9" }), db);
    expect(await getItem(a.id, db)).toMatchObject({ stockLow: "1.0000", stockMax: "5.0000" });
  });
});

test("区分を規格 ON で保存: 見える規格 0 件の品目に「規格1」、既にある品目はそのまま", async () => {
  await withRollback(async (db) => {
    const cid = await category(db, "区分X", { usesSpecs: false, tracksInventory: false });
    const unitId = await unit(db);
    const a = await createItem(USER, { name: "A", categoryId: cid, unitId }, db);
    const b = await createItem(USER, { name: "B", categoryId: cid, unitId }, db);
    await db.insert(specs).values({ itemId: b.id, name: "既存", sortOrder: 3 });
    const [aBase] = await db
      .select()
      .from(specs)
      .where(and(eq(specs.itemId, a.id), eq(specs.isBase, true)));
    await givePrices(db, aBase.id, 11, 22);
    const [c] = await db.select().from(itemCategories).where(eq(itemCategories.id, cid));
    await updateItemCategory(
      USER,
      {
        id: cid,
        version: c.version,
        name: c.name,
        defaultTaxCategoryId: REDUCED,
        pricingMode: "standard",
        tracksInventory: false,
        splitInventoryBySupplier: false,
        allowsSurcharge: false,
        allowsAuxiliaryQuantity: false,
        allowsOwnHarvest: false,
        allowsSettlementAdjustment: false,
        usesSpecs: true,
        printSpecOnDocuments: false,
        surcharges: [],
        auxiliaries: [],
        updatePastNames: false,
      },
      db,
    );
    const aSpecs = await specsOf(db, a.id);
    expect(aSpecs.map((s) => s.name)).toEqual(["__BASE__", "規格1"]);
    expect(await linesOf(db, aSpecs[1].id)).toEqual([{ p: 11, s: 22 }]);
    expect((await specsOf(db, b.id)).map((s) => s.name)).toEqual(["__BASE__", "既存"]);
  });
});

test("reorderSpecs: 並びが入れ替わり、品目の version は変わらない。他の品目の規格は拒む", async () => {
  await withRollback(async (db) => {
    const a = await setup(db);
    await updateItem(USER, a.input({ specs: [row("大", { id: a.first }), row("小")] }), db);
    const d = (await getItem(a.id, db))!;
    await reorderSpecs(USER, { itemId: a.id, ids: [d.specs[1].id, d.specs[0].id] }, db);
    const after = (await getItem(a.id, db))!;
    expect(after.specs.map((s) => s.name)).toEqual(["小", "大"]);
    expect(after.version).toBe(d.version);
    const [it] = await db.select().from(items).where(eq(items.id, a.id));
    expect(it.version).toBe(d.version);
    const base = (await specsOf(db, a.id)).find((s) => s.isBase)!;
    await expect(reorderSpecs(USER, { itemId: a.id, ids: [base.id] }, db)).rejects.toMatchObject({
      code: "rule_violation",
    });
  });
});

test("2 件の規格の名前を 1 回の保存で入れ替えられる", async () => {
  await withRollback(async (db) => {
    const s = await setup(db);
    await updateItem(USER, s.input({ specs: [row("A", { id: s.first }), row("B")] }), db);
    const [a, b] = (await getItem(s.id, db))!.specs;
    const v = (await getItem(s.id, db))!.version;
    await updateItem(USER, s.input({ version: v, specs: [row("B", { id: a.id }), row("A", { id: b.id })] }), db);
    expect((await specsOf(db, s.id)).filter((x) => !x.isBase).map((x) => [x.id, x.name])).toEqual([
      [a.id, "B"],
      [b.id, "A"],
    ]);
  });
});

test("setStockThreshold: 品目は品目の閾値、規格は規格の閾値を書き、どちらも品目の版を上げる（規格は版を持たない）。古い版は conflict", async () => {
  await withRollback(async (db) => {
    const { id, first } = await setup(db);
    const set = (target: "item" | "spec", targetId: string, version: number, stockMax: string, stockLow: string) =>
      setStockThreshold(USER, StockThresholdInput.parse({ target, id: targetId, version, stockMax, stockLow }), db);

    await set("item", id, 1, "100", "20");
    let d = (await getItem(id, db))!;
    expect([d.stockMax, d.stockLow, d.version]).toEqual(["100.0000", "20.0000", 2]);
    await expect(set("item", id, 1, "50", "10")).rejects.toThrow(CONFLICT_MESSAGE);

    await set("spec", first!, 2, "30", "5");
    d = (await getItem(id, db))!;
    expect(d.version).toBe(3);
    expect(d.specs.find((s) => s.id === first)).toMatchObject({ stockMax: "30.0000", stockLow: "5.0000" });
    await expect(set("spec", first!, 2, "31", "5")).rejects.toThrow(CONFLICT_MESSAGE);
  });
});

test("setStockThreshold: zod を通らない値（下限 > 上限）は DB の CHECK で止まり、何も書かない", async () => {
  await withRollback(async (db) => {
    const { id, first } = await setup(db);
    for (const [target, targetId] of [
      ["item", id],
      ["spec", first!],
    ] as const) {
      await expect(
        setStockThreshold(USER, { target, id: targetId, version: 1, stockMax: "5", stockLow: "10" }, db),
      ).rejects.toThrow();
    }
    const d = (await getItem(id, db))!;
    expect([d.stockMax, d.stockLow, d.version]).toEqual([null, null, 1]);
    expect(d.specs.find((s) => s.id === first)).toMatchObject({ stockMax: null, stockLow: null });
  });
});
