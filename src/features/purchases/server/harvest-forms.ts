// 責務: 収穫の読み出し（対象の区分・品目：規格の候補・詳細の画面の値）。設計 2026-12-07-harvest §4.1・§4.3
import "server-only";

import { and, asc, eq, inArray, or } from "drizzle-orm";

import type { RoundingMethod } from "@/core/money-rounding";
import { getDb, type Db } from "@/platform/db/client";
import { auxiliaryQuantityTypes, itemCategories, items, partners, specs, units } from "@/platform/db/schema";

import { itemSpecLabel } from "@/core/list-query";
import { readDocument, type PurchaseFormDocument } from "./purchase-forms";
import { visibleSpec } from "./visible-spec";

/** 収穫の対象の区分: 収穫 ON・利用停止でない・調整項目でない（WinUI HarvestDetailPage LoadHarvestCategories） */
export const harvestCategoryCond = and(
  eq(itemCategories.allowsOwnHarvest, true),
  eq(itemCategories.isSuspended, false),
  eq(itemCategories.allowsSettlementAdjustment, false),
)!;

export type HarvestFormCategory = {
  id: string;
  name: string;
  allowsAuxiliaryQuantity: boolean;
  pricingMode: "standard" | "weight_settlement";
};
export type HarvestFormData = {
  /** 対象の区分と、今の明細の区分（止めたものも） */
  categories: HarvestFormCategory[];
  document: PurchaseFormDocument | null;
  specs: { id: string; categoryId: string; itemName: string; specName: string | null; unitName: string }[];
  auxiliaryTypes: { id: string; categoryId: string; name: string; unitName: string }[];
  /** 仕入先に出す自社の名前（WinUI と同じく、無ければ「自社」） */
  companyName: string;
  /** 新規は切り捨て、既存は保存済みの端数処理（WinUI HarvestDetailPage） */
  roundingMethod: RoundingMethod;
};

export async function listHarvestCategories(db: Db = getDb()): Promise<{ id: string; name: string }[]> {
  return db
    .select({ id: itemCategories.id, name: itemCategories.name })
    .from(itemCategories)
    .where(harvestCategoryCond)
    .orderBy(asc(itemCategories.sortOrder), asc(itemCategories.name));
}

/** 一覧の絞り込みの品目：規格。利用停止も含む */
export async function listHarvestSpecs(categoryId: string, db: Db = getDb()): Promise<{ id: string; label: string }[]> {
  const rows = await db
    .select({ id: specs.id, itemName: items.name, specName: specs.name, isBase: specs.isBase })
    .from(specs)
    .innerJoin(items, eq(items.id, specs.itemId))
    .innerJoin(itemCategories, eq(itemCategories.id, items.categoryId))
    .where(and(eq(itemCategories.id, categoryId), visibleSpec))
    .orderBy(asc(items.sortOrder), asc(items.name), asc(specs.sortOrder), asc(specs.name));
  return rows.map((r) => ({ id: r.id, label: itemSpecLabel(r.itemName, r.isBase ? null : r.specName) }));
}

/** 詳細の画面の値。id が null なら新規。収穫でない・無い ID は null。選べるものは利用停止を除き、今の明細にあるものは含める */
export async function getHarvestForm(id: string | null, db: Db = getDb()): Promise<HarvestFormData | null> {
  const document = id === null ? null : await readDocument(db, id, "harvest");
  if (id !== null && !document) return null;
  const lines = document?.lines ?? [];
  const lineCategoryIds = lines.map((l) => l.categoryId);
  const lineSpecIds = lines.map((l) => l.specId);
  const lineTypeIds = lines.flatMap((l) => l.auxiliaries.map((a) => a.typeId));

  const categories = await db
    .select({
      id: itemCategories.id,
      name: itemCategories.name,
      allowsAuxiliaryQuantity: itemCategories.allowsAuxiliaryQuantity,
      pricingMode: itemCategories.pricingMode,
    })
    .from(itemCategories)
    .where(
      or(harvestCategoryCond, lineCategoryIds.length === 0 ? undefined : inArray(itemCategories.id, lineCategoryIds)),
    )
    .orderBy(asc(itemCategories.sortOrder), asc(itemCategories.name));

  const specRows = await db
    .select({
      id: specs.id,
      categoryId: items.categoryId,
      itemName: items.name,
      specName: specs.name,
      isBase: specs.isBase,
      unitName: units.name,
    })
    .from(specs)
    .innerJoin(items, eq(items.id, specs.itemId))
    .innerJoin(units, eq(units.id, items.unitId))
    .innerJoin(itemCategories, eq(itemCategories.id, items.categoryId))
    .where(
      or(
        and(harvestCategoryCond, eq(items.isSuspended, false), eq(specs.isSuspended, false), visibleSpec),
        lineSpecIds.length === 0 ? undefined : inArray(specs.id, lineSpecIds),
      ),
    )
    .orderBy(asc(items.sortOrder), asc(items.name), asc(specs.sortOrder), asc(specs.name));

  const auxiliaryTypes = await db
    .select({
      id: auxiliaryQuantityTypes.id,
      categoryId: auxiliaryQuantityTypes.itemCategoryId,
      name: auxiliaryQuantityTypes.name,
      unitName: units.name,
    })
    .from(auxiliaryQuantityTypes)
    .innerJoin(units, eq(units.id, auxiliaryQuantityTypes.unitId))
    .where(
      or(
        // 今の明細の区分の付帯も選べる（保存と同じ）
        and(
          inArray(
            auxiliaryQuantityTypes.itemCategoryId,
            categories.map((c) => c.id),
          ),
          eq(auxiliaryQuantityTypes.isSuspended, false),
        ),
        lineTypeIds.length === 0 ? undefined : inArray(auxiliaryQuantityTypes.id, lineTypeIds),
      ),
    )
    .orderBy(asc(auxiliaryQuantityTypes.sortOrder), asc(auxiliaryQuantityTypes.name));

  const [company] = await db.select({ name: partners.name }).from(partners).where(eq(partners.isSystemCompany, true));

  return {
    categories,
    document,
    specs: specRows.map(({ isBase, ...s }) => ({ ...s, specName: isBase ? null : s.specName })),
    auxiliaryTypes,
    companyName: company?.name ?? "自社",
    roundingMethod: document?.roundingMethod ?? "floor",
  };
}
