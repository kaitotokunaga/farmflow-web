// 責務: クイック仕入の画面の値（区分の一覧、選んだ区分の選択肢と最近使った順）。設計 2026-12-07-quick-purchase-drafts §4.2
import "server-only";

import { and, asc, desc, eq, isNull } from "drizzle-orm";

import { getDb, type Db } from "@/platform/db/client";
import { items, purchaseDocuments, purchaseLines, specs } from "@/platform/db/schema";

import { getPurchaseForm, listPurchaseCategories, type PurchaseFormData } from "./purchase-forms";

export type QuickPurchaseData = {
  categories: { id: string; name: string }[];
  /** 選んだ区分の選択肢（仕入の新規と同じ）。区分を選んでいない・無い区分は null */
  form: PurchaseFormData | null;
  /** その区分の取消していない仕入の明細の新しい順（重複なし）。画面は orderByRecent で並べる */
  recentPartnerIds: string[];
  recentSpecIds: string[];
};

// shortcut: 最近の明細 200 行だけを見る。選択肢が 200 を超えて「最近」を広げたくなったら SQL で集約する
const RECENT_LINES = 200;

export async function getQuickPurchaseData(categoryId: string | null, db: Db = getDb()): Promise<QuickPurchaseData> {
  const categories = await listPurchaseCategories(db);
  const form = categoryId === null ? null : await getPurchaseForm(categoryId, null, db);
  if (categoryId === null || form === null) return { categories, form, recentPartnerIds: [], recentSpecIds: [] };

  const recent = await db
    .select({ partnerId: purchaseDocuments.partnerId, specId: purchaseLines.specId })
    .from(purchaseLines)
    .innerJoin(purchaseDocuments, eq(purchaseDocuments.id, purchaseLines.documentId))
    .innerJoin(specs, eq(specs.id, purchaseLines.specId))
    .innerJoin(items, eq(items.id, specs.itemId))
    .where(
      and(eq(items.categoryId, categoryId), eq(purchaseDocuments.kind, "purchase"), isNull(purchaseDocuments.voidedAt)),
    )
    .orderBy(desc(purchaseDocuments.purchaseDate), desc(purchaseDocuments.createdAt), asc(purchaseLines.lineNo))
    .limit(RECENT_LINES);
  return {
    categories,
    form,
    recentPartnerIds: [...new Set(recent.flatMap((r) => (r.partnerId === null ? [] : [r.partnerId])))],
    recentSpecIds: [...new Set(recent.map((r) => r.specId))],
  };
}
