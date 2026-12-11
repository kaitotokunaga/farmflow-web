// 責務: 区分（品目区分）マスタと子（加算区分・付帯数量区分）の読み書き（一覧・詳細・作る・直す・停止／再開・並べ替え・過去の名前の更新）
import "server-only";

import { asc, eq, inArray, or, sql } from "drizzle-orm";

import { getDb, type Db } from "@/platform/db/client";
import {
  auxiliaryQuantityTypes,
  inventoryAdjustmentAuxiliaries,
  inventoryAdjustments,
  itemCategories,
  items,
  purchaseLineAuxiliaries,
  purchaseLines,
  salesLineAuxiliaries,
  salesLines,
  specs,
  surchargeTypes,
  taxCategories,
  units,
} from "@/platform/db/schema";
import { BusinessError, notFound } from "@/platform/errors";
import { runInTransaction } from "@/platform/tx/run-in-transaction";
import { bumpVersion } from "@/platform/tx/version";

import type { CreateItemCategoryInput, UpdateItemCategoryInput } from "../rules/item-category-input";
import { categorySubtitle, NEW_CATEGORY_DEFAULTS, normalizeCategoryFlags } from "../rules/item-category-rules";
import type { SetSuspendedInput } from "../rules/master-input";
import { duplicateName, guardUnique } from "./guard-unique";
import { ensureVisibleSpecs } from "./visible-spec";

type CategoryRow = typeof itemCategories.$inferSelect;
type SurchargeRow = typeof surchargeTypes.$inferSelect;
type AuxiliaryRow = typeof auxiliaryQuantityTypes.$inferSelect;
export type ItemCategoryListItem = Pick<CategoryRow, "id" | "name" | "isSuspended"> & { subtitle: string };
export type ItemCategoryDetailData = Omit<
  CategoryRow,
  "sortOrder" | "memo" | "createdAt" | "createdBy" | "updatedAt" | "updatedBy"
> & {
  surcharges: Pick<SurchargeRow, "id" | "name" | "surchargeUnitPrice" | "isSuspended">[];
  auxiliaries: (Pick<AuxiliaryRow, "id" | "name" | "unitId" | "isSuspended"> & { unitName: string })[];
  taxCategoryOptions: { id: string; name: string }[];
  unitOptions: { id: string; name: string }[];
};

/** 在庫のビューは区分の今の計算方式で数えるため、明細のある区分で変えると過去の在庫が数え直される（F-041） */
export const PRICING_MODE_LOCKED_MESSAGE = "仕入・販売・在庫調整の明細がある区分は、金額計算方式を変えられません";

const guardName = <T>(run: () => Promise<T>) => guardUnique(duplicateName("item_categories_name_key"), run);

/** 停止中も返す（一覧で「停止中」と出すのは WinUI 版のマスタ画面と同じ） */
export async function listItemCategories(db: Db = getDb()): Promise<ItemCategoryListItem[]> {
  const rows = await db.select().from(itemCategories).orderBy(asc(itemCategories.sortOrder), asc(itemCategories.name));
  return rows.map((c) => ({ id: c.id, name: c.name, isSuspended: c.isSuspended, subtitle: categorySubtitle(c) }));
}

export async function getItemCategory(id: string, db: Db = getDb()): Promise<ItemCategoryDetailData | null> {
  const [c] = await db.select().from(itemCategories).where(eq(itemCategories.id, id));
  if (!c) return null;
  const [surcharges, auxiliaries] = await Promise.all([
    db
      .select({
        id: surchargeTypes.id,
        name: surchargeTypes.name,
        surchargeUnitPrice: surchargeTypes.surchargeUnitPrice,
        isSuspended: surchargeTypes.isSuspended,
      })
      .from(surchargeTypes)
      .where(eq(surchargeTypes.itemCategoryId, id))
      .orderBy(asc(surchargeTypes.sortOrder), asc(surchargeTypes.name)),
    db
      .select({
        id: auxiliaryQuantityTypes.id,
        name: auxiliaryQuantityTypes.name,
        unitId: auxiliaryQuantityTypes.unitId,
        unitName: units.name,
        isSuspended: auxiliaryQuantityTypes.isSuspended,
      })
      .from(auxiliaryQuantityTypes)
      .innerJoin(units, eq(units.id, auxiliaryQuantityTypes.unitId))
      .where(eq(auxiliaryQuantityTypes.itemCategoryId, id))
      .orderBy(asc(auxiliaryQuantityTypes.sortOrder), asc(auxiliaryQuantityTypes.name)),
  ]);
  const usedUnitIds = auxiliaries.map((a) => a.unitId);
  const [taxCategoryOptions, unitOptions] = await Promise.all([
    db
      .select({ id: taxCategories.id, name: taxCategories.name })
      .from(taxCategories)
      .where(or(eq(taxCategories.isSuspended, false), eq(taxCategories.id, c.defaultTaxCategoryId)))
      .orderBy(asc(taxCategories.sortOrder), asc(taxCategories.name)),
    db
      .select({ id: units.id, name: units.name })
      .from(units)
      .where(or(eq(units.isSuspended, false), usedUnitIds.length ? inArray(units.id, usedUnitIds) : undefined))
      .orderBy(asc(units.sortOrder), asc(units.name)),
  ]);
  return { ...c, surcharges, auxiliaries, taxCategoryOptions, unitOptions };
}

/** 既定は WinUI 版の新規（在庫・規格 ON、軽減）。並び順は今の最大＋1（0 件なら 0） */
export async function createItemCategory(
  userId: string,
  input: CreateItemCategoryInput,
  db: Db = getDb(),
): Promise<{ id: string }> {
  return guardName(() =>
    runInTransaction(db, userId, async (tx) => {
      const [row] = await tx
        .insert(itemCategories)
        .values({
          ...NEW_CATEGORY_DEFAULTS,
          name: input.name,
          sortOrder: sql`(select coalesce(max(${itemCategories.sortOrder}), -1) + 1 from ${itemCategories})`,
        })
        .returning({ id: itemCategories.id });
      return row;
    }),
  );
}

/** 区分の version で子ごと止める。旗は拒まずに正規化。OFF の旗の子は送られても触らず、既存の子も消さない */
export async function updateItemCategory(
  userId: string,
  input: UpdateItemCategoryInput,
  db: Db = getDb(),
): Promise<void> {
  await guardName(() =>
    runInTransaction(db, userId, async (tx) => {
      await bumpVersion(tx, itemCategories, input.id, input.version);
      const flags = normalizeCategoryFlags(input);
      const [current] = await tx
        .select({ pricingMode: itemCategories.pricingMode })
        .from(itemCategories)
        .where(eq(itemCategories.id, input.id));
      if (current.pricingMode !== flags.pricingMode) {
        const specIds = tx
          .select({ id: specs.id })
          .from(specs)
          .innerJoin(items, eq(items.id, specs.itemId))
          .where(eq(items.categoryId, input.id));
        const [{ used }] = await tx.execute<{ used: boolean }>(sql`select
          exists (select 1 from ${purchaseLines} where ${inArray(purchaseLines.specId, specIds)})
          or exists (select 1 from ${salesLines} where ${inArray(salesLines.specId, specIds)})
          or exists (select 1 from ${inventoryAdjustments} where ${inArray(inventoryAdjustments.specId, specIds)}) as used`);
        if (used) throw new BusinessError("rule_violation", PRICING_MODE_LOCKED_MESSAGE);
      }
      await tx
        .update(itemCategories)
        .set({ name: input.name, defaultTaxCategoryId: input.defaultTaxCategoryId, ...flags })
        .where(eq(itemCategories.id, input.id));

      if (flags.allowsSurcharge) {
        const existing = new Map(
          (await tx.select().from(surchargeTypes).where(eq(surchargeTypes.itemCategoryId, input.id))).map((r) => [
            r.id,
            r,
          ]),
        );
        for (const [i, r] of input.surcharges.entries()) {
          const values = {
            name: r.name,
            surchargeUnitPrice: r.surchargeUnitPrice,
            isSuspended: r.isSuspended,
            sortOrder: i,
          };
          if (!r.id) {
            await tx.insert(surchargeTypes).values({ ...values, itemCategoryId: input.id });
            continue;
          }
          const old = existing.get(r.id);
          if (!old) throw notFound();
          await tx.update(surchargeTypes).set(values).where(eq(surchargeTypes.id, r.id));
          if (input.updatePastNames && old.name !== r.name)
            await tx.update(salesLines).set({ surchargeName: r.name }).where(eq(salesLines.surchargeTypeId, r.id));
        }
      }

      if (flags.allowsAuxiliaryQuantity) {
        const existing = new Map(
          (
            await tx
              .select({ row: auxiliaryQuantityTypes, unitName: units.name })
              .from(auxiliaryQuantityTypes)
              .innerJoin(units, eq(units.id, auxiliaryQuantityTypes.unitId))
              .where(eq(auxiliaryQuantityTypes.itemCategoryId, input.id))
          ).map((r) => [r.row.id, r]),
        );
        const unitNames = new Map(
          (await tx.select({ id: units.id, name: units.name }).from(units)).map((u) => [u.id, u.name]),
        );
        for (const [i, r] of input.auxiliaries.entries()) {
          const values = { name: r.name, unitId: r.unitId, isSuspended: r.isSuspended, sortOrder: i };
          if (!r.id) {
            await tx.insert(auxiliaryQuantityTypes).values({ ...values, itemCategoryId: input.id });
            continue;
          }
          const old = existing.get(r.id);
          if (!old) throw notFound();
          await tx.update(auxiliaryQuantityTypes).set(values).where(eq(auxiliaryQuantityTypes.id, r.id));
          const unitName = unitNames.get(r.unitId);
          if (
            input.updatePastNames &&
            unitName !== undefined &&
            (old.row.name !== r.name || old.unitName !== unitName)
          ) {
            const snapshot = { name: r.name, unitName };
            await tx
              .update(purchaseLineAuxiliaries)
              .set(snapshot)
              .where(eq(purchaseLineAuxiliaries.auxiliaryQuantityTypeId, r.id));
            await tx
              .update(salesLineAuxiliaries)
              .set(snapshot)
              .where(eq(salesLineAuxiliaries.auxiliaryQuantityTypeId, r.id));
            await tx
              .update(inventoryAdjustmentAuxiliaries)
              .set(snapshot)
              .where(eq(inventoryAdjustmentAuxiliaries.auxiliaryQuantityTypeId, r.id));
          }
        }
      }

      if (flags.usesSpecs) {
        const rows = await tx.select({ id: items.id }).from(items).where(eq(items.categoryId, input.id));
        await ensureVisibleSpecs(
          tx,
          rows.map((r) => r.id),
          true,
        );
      }
    }),
  );
}

export async function setItemCategorySuspended(
  userId: string,
  input: SetSuspendedInput,
  db: Db = getDb(),
): Promise<void> {
  await runInTransaction(db, userId, async (tx) => {
    await bumpVersion(tx, itemCategories, input.id, input.version);
    await tx.update(itemCategories).set({ isSuspended: input.isSuspended }).where(eq(itemCategories.id, input.id));
  });
}

/** 渡した順に並び順を 0 から振り直す。version は見ず上げない（設計 §4.3） */
export async function reorderItemCategories(userId: string, ids: string[], db: Db = getDb()): Promise<void> {
  await runInTransaction(db, userId, async (tx) => {
    for (const [i, id] of ids.entries())
      await tx.update(itemCategories).set({ sortOrder: i }).where(eq(itemCategories.id, id));
  });
}
