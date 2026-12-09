// 責務: 仕入の 1 明細の清算重量・単価だけを替えて、伝票 1 の保存（検査・金額・版）を通す。設計 2026-12-09-supplier-flow §4.5
import "server-only";

import { inArray } from "drizzle-orm";

import { Decimal } from "@/core/decimal";
import { getDb, type Db } from "@/platform/db/client";
import { itemCategories } from "@/platform/db/schema";
import { conflict, notFound } from "@/platform/errors";

import type { SavePurchaseInput } from "../rules/purchase-input";
import type { SettleLineInput } from "../rules/supplier-flow";

import { decOrNull } from "./decimal";
import { readDocument } from "./purchase-forms";
import { savePurchase } from "./save-purchase";

/**
 * 保存済みの伝票を入力に組み直す（replaceLines は入力に無い明細を消すので、全部の明細と付帯・メモ・税を写す）。
 * 振り分け（split-purchase-line）と共有する
 */
export async function readLineEditInput(
  db: Db,
  key: { documentId: string; version: number; lineId: string },
): Promise<{ save: SavePurchaseInput; index: number }> {
  const doc = await readDocument(db, key.documentId);
  if (!doc || doc.partnerId === null) throw notFound();
  // 読んだ後の変更は savePurchase の版の確認が止める。ここは読んだ値が画面の版と同じかだけ
  if (doc.version !== key.version) throw conflict();
  const index = doc.lines.findIndex((l) => l.id === key.lineId);
  if (index < 0) throw notFound();

  const categories = await db
    .select({
      id: itemCategories.id,
      pricingMode: itemCategories.pricingMode,
      requiresStrictInboundQuantity: itemCategories.requiresStrictInboundQuantity,
    })
    .from(itemCategories)
    .where(inArray(itemCategories.id, [...new Set(doc.lines.map((l) => l.categoryId))]));
  const category = new Map(categories.map((c) => [c.id, c]));

  const save: SavePurchaseInput = {
    id: doc.id,
    version: key.version,
    categoryId: doc.lines[index].categoryId,
    purchaseDate: doc.purchaseDate,
    deliveryDate: doc.deliveryDate,
    partnerId: doc.partnerId,
    memo: doc.memo ?? "",
    internalMemo: doc.internalMemo ?? "",
    renumberConfirmed: false,
    lines: doc.lines.map((l) => {
      const c = category.get(l.categoryId)!;
      return {
        id: l.id,
        specId: l.specId,
        pricingMode: c.pricingMode,
        requiresStrictInboundQuantity: c.requiresStrictInboundQuantity,
        quantity: decOrNull(l.quantity),
        grossQuantity: decOrNull(l.grossQuantity),
        inboundQuantity: Decimal.parse(l.inboundQuantity),
        unitPrice: Decimal.parse(l.unitPrice),
        unitPriceTaxMode: l.unitPriceTaxMode,
        taxCategoryId: l.taxCategoryId,
        memo: l.memo ?? "",
        internalMemo: l.internalMemo ?? "",
        auxiliaries: l.auxiliaries.map((a) => ({ typeId: a.typeId, quantity: Decimal.parse(a.quantity) })),
      };
    }),
  };
  return { save, index };
}

export async function settlePurchaseLine(
  userId: string,
  input: SettleLineInput,
  db: Db = getDb(),
): Promise<{ id: string; version: number }> {
  const { save, index } = await readLineEditInput(db, input);
  save.lines[index] = { ...save.lines[index], quantity: input.quantity, unitPrice: input.unitPrice };
  await savePurchase(userId, save, db);
  return { id: input.documentId, version: input.version + 1 };
}
