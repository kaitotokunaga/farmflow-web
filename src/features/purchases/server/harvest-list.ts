// 責務: 収穫一覧の読み出し（取引ごと）。絞り込み・ページ送り・全ページの合計・品目：規格ごとの数量は SQL で。設計 2026-12-07-harvest §4.2
import "server-only";

import { and, asc, desc, eq, gte, ilike, inArray, isNull, lte, not, or, sql, type SQL } from "drizzle-orm";

import { Decimal } from "@/core/decimal";
import { getDb, type Db } from "@/platform/db/client";
import { itemCategories, items, purchaseDocuments, purchaseLines, specs, units } from "@/platform/db/schema";

import { harvestLineTitle, type HarvestListFilter, type SpecQuantityTotal } from "../rules/harvest-list";
import { documentTotals, totalLines } from "../rules/purchase-amounts";
import type { ListSummary } from "../rules/purchase-list";
import {
  amountSums,
  describeLine,
  escapeLike,
  lineExists,
  lineFields,
  offset,
  PAGE_SIZE,
  readAuxiliaries,
  specTitle,
} from "./purchase-list";

export type HarvestRow = {
  id: string;
  documentNumber: string;
  purchaseDate: string;
  deliveryDate: string | null;
  /** 明細番号順。見出しは `{区分} {品目：規格}`、2 行目は数量（標準の形） */
  details: { title: string; caption: string }[];
  totalLines: string[];
};

/** 区分・品目：規格の絞り込み（明細に掛ける） */
function lineScope(f: HarvestListFilter): SQL[] {
  return [
    ...(f.categoryId ? [eq(items.categoryId, f.categoryId)] : []),
    ...(f.specId ? [eq(purchaseLines.specId, f.specId)] : []),
  ];
}

function documentScope(db: Db, f: HarvestListFilter): SQL[] {
  const pattern = `%${escapeLike(f.q)}%`;
  const lineConds = lineScope(f);
  return [
    eq(purchaseDocuments.kind, "harvest"),
    isNull(purchaseDocuments.voidedAt),
    gte(purchaseDocuments.purchaseDate, f.from),
    lte(purchaseDocuments.purchaseDate, f.to),
    ...(lineConds.length > 0 ? [lineExists(db, ...lineConds)] : []),
    // 収穫番号・メモ・品目名・規格名（WinUI HarvestListPage と同じ範囲）
    ...(f.q
      ? [
          or(
            ilike(purchaseDocuments.documentNumber, pattern),
            ilike(purchaseDocuments.memo, pattern),
            ilike(purchaseDocuments.internalMemo, pattern),
            lineExists(
              db,
              or(
                ilike(purchaseLines.memo, pattern),
                ilike(purchaseLines.internalMemo, pattern),
                ilike(items.name, pattern),
                and(not(specs.isBase), ilike(specs.name, pattern)),
              )!,
            ),
          )!,
        ]
      : []),
  ];
}

export async function listHarvests(
  filter: HarvestListFilter,
  db: Db = getDb(),
): Promise<{ rows: HarvestRow[]; hasNext: boolean; summary: ListSummary; specTotals: SpecQuantityTotal[] }> {
  const where = and(...documentScope(db, filter));
  const [docs, [summary], totals] = await Promise.all([
    db
      .select({
        id: purchaseDocuments.id,
        documentNumber: purchaseDocuments.documentNumber,
        purchaseDate: purchaseDocuments.purchaseDate,
        deliveryDate: purchaseDocuments.deliveryDate,
      })
      .from(purchaseDocuments)
      .where(where)
      .orderBy(desc(purchaseDocuments.purchaseDate), desc(purchaseDocuments.documentNumber))
      .limit(PAGE_SIZE + 1)
      .offset(offset(filter.page)),
    // 収穫に未確定の明細は無い
    db
      .select({ count: sql<string>`count(distinct ${purchaseDocuments.id})`, ...amountSums })
      .from(purchaseLines)
      .innerJoin(purchaseDocuments, eq(purchaseDocuments.id, purchaseLines.documentId))
      .where(where),
    // 区分・品目：規格を選んだときは、その明細の数量だけを足す
    db
      .select({
        specId: specs.id,
        itemName: items.name,
        specName: specs.name,
        isBase: specs.isBase,
        usesSpecs: itemCategories.usesSpecs,
        unitName: units.name,
        quantity: sql<string>`sum(${purchaseLines.quantity})`,
      })
      .from(purchaseLines)
      .innerJoin(purchaseDocuments, eq(purchaseDocuments.id, purchaseLines.documentId))
      .innerJoin(specs, eq(specs.id, purchaseLines.specId))
      .innerJoin(items, eq(items.id, specs.itemId))
      .innerJoin(units, eq(units.id, items.unitId))
      .innerJoin(itemCategories, eq(itemCategories.id, items.categoryId))
      .where(and(where, ...lineScope(filter)))
      .groupBy(specs.id, items.name, specs.name, specs.isBase, itemCategories.usesSpecs, units.name)
      .having(sql`sum(${purchaseLines.quantity}) <> 0`)
      .orderBy(asc(items.name), asc(specs.name)),
  ]);

  const shown = docs.slice(0, PAGE_SIZE);
  const lines =
    shown.length === 0
      ? []
      : await db
          .select({ ...lineFields, categoryName: itemCategories.name })
          .from(purchaseLines)
          .innerJoin(specs, eq(specs.id, purchaseLines.specId))
          .innerJoin(items, eq(items.id, specs.itemId))
          .innerJoin(units, eq(units.id, items.unitId))
          .innerJoin(itemCategories, eq(itemCategories.id, items.categoryId))
          .where(
            inArray(
              purchaseLines.documentId,
              shown.map((d) => d.id),
            ),
          )
          .orderBy(asc(purchaseLines.lineNo));
  const auxiliaries = await readAuxiliaries(
    db,
    lines.map((l) => l.id),
  );
  const rows = shown.map((d) => {
    const ls = lines.filter((l) => l.documentId === d.id);
    return {
      ...d,
      details: ls.map((l) => {
        // 収穫は重量清算の区分でも数量だけ（標準の形）
        const { title, caption } = describeLine({ ...l, pricingMode: "standard" }, auxiliaries);
        return { title: harvestLineTitle(l.categoryName, title), caption };
      }),
      totalLines: totalLines(documentTotals(ls)),
    };
  });
  return {
    rows,
    hasNext: docs.length > PAGE_SIZE,
    summary: {
      count: Number(summary.count),
      unconfirmedCount: 0,
      taxExcluded: Number(summary.taxExcluded),
      taxIncluded: Number(summary.taxIncluded),
    },
    specTotals: totals.map((t) => ({
      label: specTitle(t),
      unitName: t.unitName,
      quantity: Decimal.parse(t.quantity),
    })),
  };
}
