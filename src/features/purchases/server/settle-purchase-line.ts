// 責務: 仕入の 1 明細の清算重量・単価だけを替えて、伝票 1 の保存（検査・金額・版）を通す。設計 2026-12-09-supplier-flow §4.5
import "server-only";

import { inArray } from "drizzle-orm";

import { Decimal } from "@/core/decimal";
import { getDb, type Db } from "@/platform/db/client";
import { itemCategories } from "@/platform/db/schema";
import { conflict, notFound } from "@/platform/errors";

import type { SettleLineInput } from "../rules/supplier-flow";

import { readDocument } from "./purchase-forms";
import { savePurchase } from "./save-purchase";

const decOrNull = (s: string | null) => (s === null ? null : Decimal.parse(s));

/** 保存済みの伝票を入力に組み直す（replaceLines は入力に無い明細を消すので、全部の明細と付帯・メモ・税を写す） */
export async function settlePurchaseLine(
  userId: string,
  input: SettleLineInput,
  db: Db = getDb(),
): Promise<{ id: string; version: number }> {
  const doc = await readDocument(db, input.documentId);
  if (!doc || doc.partnerId === null) throw notFound();
  // 読んだ後の変更は savePurchase の版の確認が止める。ここは読んだ値が画面の版と同じかだけ
  if (doc.version !== input.version) throw conflict();
  const target = doc.lines.find((l) => l.id === input.lineId);
  if (!target) throw notFound();

  const categories = await db
    .select({
      id: itemCategories.id,
      pricingMode: itemCategories.pricingMode,
      requiresStrictInboundQuantity: itemCategories.requiresStrictInboundQuantity,
    })
    .from(itemCategories)
    .where(inArray(itemCategories.id, [...new Set(doc.lines.map((l) => l.categoryId))]));
  const category = new Map(categories.map((c) => [c.id, c]));

  await savePurchase(
    userId,
    {
      id: doc.id,
      version: input.version,
      categoryId: target.categoryId,
      purchaseDate: doc.purchaseDate,
      deliveryDate: doc.deliveryDate,
      partnerId: doc.partnerId,
      memo: doc.memo ?? "",
      internalMemo: doc.internalMemo ?? "",
      renumberConfirmed: false,
      lines: doc.lines.map((l) => {
        const c = category.get(l.categoryId)!;
        const settled = l.id === input.lineId;
        return {
          id: l.id,
          specId: l.specId,
          pricingMode: c.pricingMode,
          requiresStrictInboundQuantity: c.requiresStrictInboundQuantity,
          quantity: settled ? input.quantity : decOrNull(l.quantity),
          grossQuantity: decOrNull(l.grossQuantity),
          inboundQuantity: Decimal.parse(l.inboundQuantity),
          unitPrice: settled ? input.unitPrice : Decimal.parse(l.unitPrice),
          unitPriceTaxMode: l.unitPriceTaxMode,
          taxCategoryId: l.taxCategoryId,
          memo: l.memo ?? "",
          internalMemo: l.internalMemo ?? "",
          auxiliaries: l.auxiliaries.map((a) => ({ typeId: a.typeId, quantity: Decimal.parse(a.quantity) })),
        };
      }),
    },
    db,
  );
  return { id: doc.id, version: input.version + 1 };
}
