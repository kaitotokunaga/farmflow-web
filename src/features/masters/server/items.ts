// 責務: 品目と規格の読み書き（一覧・詳細・作る・直す・停止／再開・並べ替え）。品目の version で規格ごと止める（設計 §4.3.1）
import "server-only";

import { and, asc, eq, inArray, or, sql } from "drizzle-orm";

import { getDb, type Db } from "@/platform/db/client";
import { itemCategories, items, specs, units } from "@/platform/db/schema";
import { BusinessError } from "@/platform/errors";
import { runInTransaction } from "@/platform/tx/run-in-transaction";
import { bumpVersion } from "@/platform/tx/version";

import type { CreateItemInput, ReorderSpecsInput, UpdateItemInput } from "../rules/item-input";
import type { SetSuspendedInput } from "../rules/master-input";
import { BASE_SPEC_NAME } from "../rules/spec-rules";
import { guardUnique } from "./guard-unique";
import { ensureVisibleSpecs } from "./visible-spec";

type ItemRow = typeof items.$inferSelect;
type SpecRow = typeof specs.$inferSelect;
type CategoryRow = typeof itemCategories.$inferSelect;
export type ItemListItem = Pick<ItemRow, "id" | "name" | "categoryId" | "isSuspended"> & { categoryName: string };
export type ItemCategoryChoice = Pick<CategoryRow, "id" | "name" | "isSuspended">;
export type ItemDetailData = Pick<
  ItemRow,
  "id" | "name" | "categoryId" | "unitId" | "memo" | "isSuspended" | "stockLow" | "stockMax" | "version"
> & {
  basePurchaseUnitPrice: number;
  baseSalesUnitPrice: number;
  specs: Pick<
    SpecRow,
    "id" | "name" | "purchaseUnitPrice" | "salesUnitPrice" | "memo" | "isSuspended" | "stockLow" | "stockMax"
  >[];
  categoryOptions: (Pick<CategoryRow, "id" | "name" | "usesSpecs" | "tracksInventory"> & { isSuspended: boolean })[];
  unitOptions: { id: string; name: string }[];
};

const guardSpecName = <T>(run: () => Promise<T>) =>
  guardUnique({ specs_item_id_name_key: { field: "specs", message: "同じ名前の規格があります" } }, run);
const notFound = () => new BusinessError("rule_violation", "その行は見つかりません。開き直してください");
const orNull = (s: string) => (s === "" ? null : s);

/** 停止中も返す。並びは区分の並び順、品目の並び順、名前 */
export async function listItems(db: Db = getDb()): Promise<ItemListItem[]> {
  return db
    .select({
      id: items.id,
      name: items.name,
      categoryId: items.categoryId,
      categoryName: itemCategories.name,
      isSuspended: items.isSuspended,
    })
    .from(items)
    .innerJoin(itemCategories, eq(itemCategories.id, items.categoryId))
    .orderBy(asc(itemCategories.sortOrder), asc(itemCategories.name), asc(items.sortOrder), asc(items.name));
}

/** 一覧のコンボ用。停止中も返す（画面で停止していないものを既定にする） */
export async function listItemCategoryChoices(db: Db = getDb()): Promise<ItemCategoryChoice[]> {
  return db
    .select({ id: itemCategories.id, name: itemCategories.name, isSuspended: itemCategories.isSuspended })
    .from(itemCategories)
    .orderBy(asc(itemCategories.sortOrder), asc(itemCategories.name));
}

export async function getItem(id: string, db: Db = getDb()): Promise<ItemDetailData | null> {
  const [item] = await db.select().from(items).where(eq(items.id, id));
  if (!item) return null;
  const all = await db.select().from(specs).where(eq(specs.itemId, id)).orderBy(asc(specs.sortOrder), asc(specs.name));
  const base = all.find((s) => s.isBase);
  const [categoryOptions, unitOptions] = await Promise.all([
    db
      .select({
        id: itemCategories.id,
        name: itemCategories.name,
        usesSpecs: itemCategories.usesSpecs,
        tracksInventory: itemCategories.tracksInventory,
        isSuspended: itemCategories.isSuspended,
      })
      .from(itemCategories)
      .where(or(eq(itemCategories.isSuspended, false), eq(itemCategories.id, item.categoryId)))
      .orderBy(asc(itemCategories.sortOrder), asc(itemCategories.name)),
    db
      .select({ id: units.id, name: units.name })
      .from(units)
      .where(or(eq(units.isSuspended, false), eq(units.id, item.unitId)))
      .orderBy(asc(units.sortOrder), asc(units.name)),
  ]);
  return {
    id: item.id,
    name: item.name,
    categoryId: item.categoryId,
    unitId: item.unitId,
    memo: item.memo,
    isSuspended: item.isSuspended,
    stockLow: item.stockLow,
    stockMax: item.stockMax,
    version: item.version,
    basePurchaseUnitPrice: base?.purchaseUnitPrice ?? 0,
    baseSalesUnitPrice: base?.salesUnitPrice ?? 0,
    specs: all
      .filter((s) => !s.isBase)
      .map((s) => ({
        id: s.id,
        name: s.name,
        purchaseUnitPrice: s.purchaseUnitPrice,
        salesUnitPrice: s.salesUnitPrice,
        memo: s.memo,
        isSuspended: s.isSuspended,
        stockLow: s.stockLow,
        stockMax: s.stockMax,
      })),
    categoryOptions,
    unitOptions,
  };
}

async function getCategory(tx: Db, id: string) {
  const [c] = await tx
    .select({ usesSpecs: itemCategories.usesSpecs, tracksInventory: itemCategories.tracksInventory })
    .from(itemCategories)
    .where(eq(itemCategories.id, id));
  if (!c)
    throw new BusinessError("invalid_input", "品目区分を選択してください。", {
      categoryId: ["品目区分を選択してください。"],
    });
  return c;
}

/** 並び順はその区分の最大＋1。ベース規格（単価 0）を作り、区分が規格を使えば「規格1」も */
export async function createItem(userId: string, input: CreateItemInput, db: Db = getDb()): Promise<{ id: string }> {
  return runInTransaction(db, userId, async (tx) => {
    const category = await getCategory(tx, input.categoryId);
    const [row] = await tx
      .insert(items)
      .values({
        name: input.name,
        categoryId: input.categoryId,
        unitId: input.unitId,
        sortOrder: sql`(select coalesce(max(${items.sortOrder}), -1) + 1 from ${items} where ${items.categoryId} = ${input.categoryId})`,
      })
      .returning({ id: items.id });
    await tx.insert(specs).values({
      itemId: row.id,
      name: BASE_SPEC_NAME,
      isBase: true,
      purchaseUnitPrice: 0,
      salesUnitPrice: 0,
    });
    await ensureVisibleSpecs(tx, [row.id], category.usesSpecs);
    return row;
  });
}

/** 品目の version で規格ごと止める。区分が在庫を扱わないとき閾値は触らず、規格を使わないときはベースの単価だけ保存する */
export async function updateItem(userId: string, input: UpdateItemInput, db: Db = getDb()): Promise<void> {
  await guardSpecName(() =>
    runInTransaction(db, userId, async (tx) => {
      await bumpVersion(tx, items, input.id, input.version);
      const category = await getCategory(tx, input.categoryId);
      await tx
        .update(items)
        .set({
          name: input.name,
          categoryId: input.categoryId,
          unitId: input.unitId,
          memo: orNull(input.memo),
          ...(category.tracksInventory ? { stockLow: input.stockLow, stockMax: input.stockMax } : {}),
        })
        .where(eq(items.id, input.id));

      if (category.usesSpecs) {
        const existing = new Map(
          (
            await tx
              .select()
              .from(specs)
              .where(and(eq(specs.itemId, input.id), eq(specs.isBase, false)))
          ).map((s) => [s.id, s]),
        );
        const updatedIds = input.specs.flatMap((r) => (r.id ? [r.id] : []));
        if (updatedIds.some((id) => !existing.has(id))) throw notFound();
        // 名前の入れ替え（A↔B）で一意制約に途中で当たらないよう、先に仮の名前（id で一意）にする
        if (updatedIds.length > 0)
          await tx
            .update(specs)
            .set({ name: sql`'__tmp__' || ${specs.id}::text` })
            .where(inArray(specs.id, updatedIds));
        for (const [i, r] of input.specs.entries()) {
          const values = {
            name: r.name,
            purchaseUnitPrice: r.purchaseUnitPrice,
            salesUnitPrice: r.salesUnitPrice,
            memo: orNull(r.memo),
            isSuspended: r.isSuspended,
            sortOrder: i + 1,
            ...(category.tracksInventory ? { stockLow: r.stockLow, stockMax: r.stockMax } : {}),
          };
          if (!r.id) {
            await tx.insert(specs).values({ ...values, itemId: input.id });
            continue;
          }
          if (!existing.has(r.id)) throw notFound();
          await tx.update(specs).set(values).where(eq(specs.id, r.id));
        }
      } else {
        await tx
          .update(specs)
          .set({ purchaseUnitPrice: input.basePurchaseUnitPrice, salesUnitPrice: input.baseSalesUnitPrice })
          .where(and(eq(specs.itemId, input.id), eq(specs.isBase, true)));
      }
      await ensureVisibleSpecs(tx, [input.id], category.usesSpecs);
    }),
  );
}

export async function setItemSuspended(userId: string, input: SetSuspendedInput, db: Db = getDb()): Promise<void> {
  await runInTransaction(db, userId, async (tx) => {
    await bumpVersion(tx, items, input.id, input.version);
    await tx.update(items).set({ isSuspended: input.isSuspended }).where(eq(items.id, input.id));
  });
}

/** 渡した順に並び順を 0 から振り直す。version は見ず上げない（設計 §4.3） */
export async function reorderItems(userId: string, ids: string[], db: Db = getDb()): Promise<void> {
  await runInTransaction(db, userId, async (tx) => {
    for (const [i, id] of ids.entries()) await tx.update(items).set({ sortOrder: i }).where(eq(items.id, id));
  });
}

/** ids はすべてその品目の見える規格であること。並びを 1.. に振り直す。品目の version は上げない */
export async function reorderSpecs(userId: string, input: ReorderSpecsInput, db: Db = getDb()): Promise<void> {
  await runInTransaction(db, userId, async (tx) => {
    const found = await tx
      .select({ id: specs.id })
      .from(specs)
      .where(and(eq(specs.itemId, input.itemId), eq(specs.isBase, false), inArray(specs.id, input.ids)));
    if (found.length !== new Set(input.ids).size) throw notFound();
    for (const [i, id] of input.ids.entries())
      await tx
        .update(specs)
        .set({ sortOrder: i + 1 })
        .where(eq(specs.id, id));
  });
}
