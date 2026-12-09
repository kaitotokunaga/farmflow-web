// 責務: 仕入の下書き（クイック仕入）の保存・削除・一覧・読み出し・件数。設計 2026-12-07-quick-purchase-drafts §4.2–§4.4
import "server-only";

import { and, count, desc, eq, isNull, sql } from "drizzle-orm";

import { Decimal } from "@/core/decimal";
import { getDb, type Db } from "@/platform/db/client";
import { itemCategories, items, partners, purchaseDrafts, specs, units } from "@/platform/db/schema";
import { BusinessError, notFound } from "@/platform/errors";
import { runInTransaction } from "@/platform/tx/run-in-transaction";

import { DRAFT_COMPLETED_MESSAGE, type QuickValues, type SavePurchaseDraftInput } from "../rules/purchase-draft";
import { specTitle } from "./purchase-list";
import { checkAuxiliaries, lockOpenDraft, readAuxiliaryTypes } from "./save-purchase";
import { visibleSpec } from "./visible-spec";

const key = (s: string | null) => (s === null ? "" : Decimal.parse(s).toKey());

/** 必須は区分だけ。選べるのは仕入の新規と同じもの。停止したものも今の下書きの値なら選べたまま */
export async function savePurchaseDraft(
  userId: string,
  input: SavePurchaseDraftInput,
  db: Db = getDb(),
): Promise<{ id: string }> {
  return runInTransaction(db, userId, async (tx) => {
    const stored = input.id === null ? null : await lockOpenDraft(tx, input.id);

    const [category] = await tx
      .select({
        categoryId: itemCategories.id,
        allowsAuxiliaryQuantity: itemCategories.allowsAuxiliaryQuantity,
        listed: sql<boolean>`NOT ${itemCategories.isSuspended} AND NOT ${itemCategories.allowsSettlementAdjustment}`,
      })
      .from(itemCategories)
      .where(eq(itemCategories.id, input.categoryId));
    if (!category || (!category.listed && stored?.categoryId !== input.categoryId)) throw notFound();

    if (input.partnerId !== null) {
      const [partner] = await tx
        .select({ selectable: sql<boolean>`${partners.isSupplier} AND NOT ${partners.isSuspended}` })
        .from(partners)
        .where(and(eq(partners.id, input.partnerId), eq(partners.isSystemCompany, false)));
      if (!partner || (!partner.selectable && stored?.partnerId !== input.partnerId)) throw notFound();
    }

    // 規格を選べば品目はその規格の品目。見える規格・品目は getPurchaseForm と同じ
    let itemId = input.itemId;
    if (input.specId !== null) {
      const [spec] = await tx
        .select({
          itemId: items.id,
          categoryId: items.categoryId,
          hidden: sql<boolean>`${specs.isSuspended} OR ${items.isSuspended} OR ${itemCategories.isSuspended} OR NOT (${visibleSpec})`,
        })
        .from(specs)
        .innerJoin(items, eq(items.id, specs.itemId))
        .innerJoin(itemCategories, eq(itemCategories.id, items.categoryId))
        .where(eq(specs.id, input.specId));
      if (!spec || spec.categoryId !== input.categoryId) throw notFound();
      if (spec.hidden && stored?.specId !== input.specId) throw notFound();
      if (itemId !== null && itemId !== spec.itemId) throw notFound();
      itemId = spec.itemId;
    } else if (itemId !== null) {
      const [item] = await tx
        .select({ categoryId: items.categoryId, isSuspended: items.isSuspended })
        .from(items)
        .where(eq(items.id, itemId));
      if (!item || item.categoryId !== input.categoryId) throw notFound();
      if (item.isSuspended && stored?.itemId !== itemId) throw notFound();
    }

    // jsonb は DB が型を見ないので、種類と数量はここで確かめる（数量は zod が十進数にしている）
    checkAuxiliaries(
      input.auxiliaries,
      category,
      await readAuxiliaryTypes(tx, [input]),
      new Set(stored?.auxiliaries.map((a) => a.typeId)),
    );

    const values = {
      categoryId: input.categoryId,
      purchaseDate: input.purchaseDate,
      partnerId: input.partnerId,
      itemId,
      specId: input.specId,
      grossQuantity: input.grossQuantity?.toString() ?? null,
      quantity: input.quantity?.toString() ?? null,
      unitPrice: input.unitPrice?.toString() ?? null,
      memo: input.memo?.trim() ? input.memo : null,
      auxiliaries: input.auxiliaries.flatMap((a) =>
        a.quantity === null ? [] : [{ typeId: a.typeId, quantity: a.quantity.toKey() }],
      ),
    };
    if (stored) {
      await tx.update(purchaseDrafts).set(values).where(eq(purchaseDrafts.id, stored.id));
      return { id: stored.id };
    }
    const [row] = await tx.insert(purchaseDrafts).values(values).returning({ id: purchaseDrafts.id });
    return row;
  });
}

/** 物理削除。仕上げ済みは仕入の元として残す */
export async function deletePurchaseDraft(userId: string, id: string, db: Db = getDb()): Promise<void> {
  await runInTransaction(db, userId, async (tx) => {
    const deleted = await tx
      .delete(purchaseDrafts)
      .where(and(eq(purchaseDrafts.id, id), isNull(purchaseDrafts.completedPurchaseId)))
      .returning({ id: purchaseDrafts.id });
    if (deleted.length > 0) return;
    const [left] = await tx.select({ id: purchaseDrafts.id }).from(purchaseDrafts).where(eq(purchaseDrafts.id, id));
    throw left ? new BusinessError("rule_violation", DRAFT_COMPLETED_MESSAGE) : notFound();
  });
}

export type PurchaseDraftRow = {
  id: string;
  createdAt: Date;
  createdBy: string | null;
  categoryId: string;
  categoryName: string;
  partnerName: string | null;
  itemLabel: string;
  quantityText: string;
  unitPriceText: string;
};

/** 仕上げていない下書きを新しい順に。停止した区分・品目・規格もそのまま出す */
export async function listPurchaseDrafts(db: Db = getDb()): Promise<PurchaseDraftRow[]> {
  const rows = await db
    .select({
      id: purchaseDrafts.id,
      createdAt: purchaseDrafts.createdAt,
      createdBy: purchaseDrafts.createdBy,
      categoryId: purchaseDrafts.categoryId,
      categoryName: itemCategories.name,
      pricingMode: itemCategories.pricingMode,
      usesSpecs: itemCategories.usesSpecs,
      partnerName: partners.name,
      itemName: items.name,
      unitName: units.name,
      specName: specs.name,
      isBase: specs.isBase,
      grossQuantity: purchaseDrafts.grossQuantity,
      quantity: purchaseDrafts.quantity,
      unitPrice: purchaseDrafts.unitPrice,
    })
    .from(purchaseDrafts)
    .innerJoin(itemCategories, eq(itemCategories.id, purchaseDrafts.categoryId))
    .leftJoin(partners, eq(partners.id, purchaseDrafts.partnerId))
    .leftJoin(items, eq(items.id, purchaseDrafts.itemId))
    .leftJoin(units, eq(units.id, items.unitId))
    .leftJoin(specs, eq(specs.id, purchaseDrafts.specId))
    .where(isNull(purchaseDrafts.completedPurchaseId))
    .orderBy(desc(purchaseDrafts.createdAt), desc(purchaseDrafts.id));
  return rows.map((r) => {
    const amount = r.pricingMode === "weight_settlement" ? r.grossQuantity : r.quantity;
    const itemLabel =
      r.itemName === null
        ? ""
        : r.specName === null || r.isBase === null
          ? `${r.itemName} 規格未定`
          : specTitle({ usesSpecs: r.usesSpecs, isBase: r.isBase, itemName: r.itemName, specName: r.specName });
    return {
      id: r.id,
      createdAt: r.createdAt,
      createdBy: r.createdBy,
      categoryId: r.categoryId,
      categoryName: r.categoryName,
      partnerName: r.partnerName,
      itemLabel,
      quantityText: amount === null ? "" : `${key(amount)}${r.unitName ?? ""}`,
      unitPriceText: key(r.unitPrice),
    };
  });
}

/** クイック仕入の画面の値。品目だけ選んだ下書きのために itemId も返す */
export async function getPurchaseDraft(
  id: string,
  db: Db = getDb(),
): Promise<(QuickValues & { id: string; itemId: string | null; completed: boolean }) | null> {
  const [d] = await db.select().from(purchaseDrafts).where(eq(purchaseDrafts.id, id));
  if (!d) return null;
  return {
    id: d.id,
    completed: d.completedPurchaseId !== null,
    categoryId: d.categoryId,
    purchaseDate: d.purchaseDate,
    partnerId: d.partnerId,
    itemId: d.itemId,
    specId: d.specId,
    grossQuantity: key(d.grossQuantity),
    quantity: key(d.quantity),
    unitPrice: key(d.unitPrice),
    memo: d.memo ?? "",
    auxiliaries: Object.fromEntries(d.auxiliaries.map((a) => [a.typeId, a.quantity])),
  };
}

export async function countOpenPurchaseDrafts(db: Db = getDb()): Promise<number> {
  const [r] = await db.select({ n: count() }).from(purchaseDrafts).where(isNull(purchaseDrafts.completedPurchaseId));
  return r.n;
}
