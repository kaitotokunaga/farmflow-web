// 責務: 締め待ちの読み取り（取引先 × 区分の未算入の集計・期間より前の件数・単価 0 の明細の数）と、未算入の伝票の条件（設計 §4.1・§9）
import "server-only";

import { and, asc, eq, gte, inArray, isNotNull, isNull, lt, lte, or, sql, type SQL } from "drizzle-orm";

import type { DateOnly } from "@/core/primitives";
import { getDb, type Db } from "@/platform/db/client";
import {
  itemCategories,
  items,
  partners,
  purchaseDocuments,
  purchaseLines,
  salesDocuments,
  salesLines,
  specs,
} from "@/platform/db/schema";

import type { AutoCreateInput, ClosingQuery } from "../rules/auto-create";
import type { Side } from "../rules/settlement-close";

export const SIDES = {
  receivable: {
    doc: salesDocuments,
    line: salesLines,
    date: salesDocuments.salesDate,
    partnerId: salesDocuments.customerId,
  },
  payable: {
    doc: purchaseDocuments,
    line: purchaseLines,
    date: purchaseDocuments.purchaseDate,
    // 支払は伝票（ヘッダ）の仕入先だけ。明細の仕入先は見ない
    partnerId: purchaseDocuments.partnerId,
  },
};

/** 未算入の伝票の条件。side の表だけの述語なので、作成の行ロック（FOR UPDATE）にもそのまま使える。区分は入れない */
export function pendingDocumentsWhere(
  side: Side,
  dates: { from: DateOnly; to: DateOnly } | { before: DateOnly },
  partnerIds?: readonly string[],
): SQL {
  const t = SIDES[side];
  return and(
    isNull(t.doc.settlementUnitId),
    isNull(t.doc.voidedAt),
    ...("before" in dates ? [lt(t.date, dates.before)] : [gte(t.date, dates.from), lte(t.date, dates.to)]),
    // 空の配列は何も選ばない（未指定と取り違えて全件にしない）
    ...(partnerIds === undefined
      ? []
      : partnerIds.length === 0
        ? [sql`false`]
        : [inArray(t.partnerId, [...partnerIds])]),
    ...(side === "payable" ? [eq(purchaseDocuments.kind, "purchase"), isNotNull(purchaseDocuments.partnerId)] : []),
  )!;
}

export type PendingCloseRow = {
  partnerId: string;
  partnerName: string;
  categoryId: string;
  categoryName: string;
  documentCount: number;
  taxExcluded: number;
  taxIncluded: number;
  unconfirmedCount: number;
  oldestDate: DateOnly;
};

export type PendingCloseData = { rows: PendingCloseRow[]; before: { count: number; oldestDate: DateOnly } | null };

export async function listPendingClose(q: ClosingQuery, db: Db = getDb()): Promise<PendingCloseData> {
  const t = SIDES[q.side];
  const partnerOldest = sql`min(min(${t.date})) over (partition by ${partners.id})`;
  // 伝票のどれかの明細（区分を問わない）の清算重量が未確定なら、伝票ごと金額から外して未確定に数える（WinUI の一覧のサマリ・ホームと同じ。設計 §6.2）
  const docUnconfirmed = sql`exists (select 1 from ${t.line} u where u.document_id = ${t.doc.id} and u.quantity is null)`;
  const amount = (mode: "exclusive" | "inclusive") =>
    sql<string>`coalesce(sum(${t.line.lineAmount}) filter (where ${t.line.unitPriceTaxMode} = ${mode} and not ${docUnconfirmed}), 0)`;
  // count・sum は bigint / numeric なので文字列で届く
  const rows = await db
    .select({
      partnerId: partners.id,
      partnerName: partners.name,
      categoryId: itemCategories.id,
      categoryName: itemCategories.name,
      documentCount: sql<string>`count(distinct ${t.doc.id})`,
      taxExcluded: amount("exclusive"),
      taxIncluded: amount("inclusive"),
      unconfirmedCount: sql<string>`count(distinct ${t.doc.id}) filter (where ${docUnconfirmed})`,
      oldestDate: sql<DateOnly>`min(${t.date})`,
    })
    .from(t.doc)
    .innerJoin(t.line, eq(t.line.documentId, t.doc.id))
    .innerJoin(specs, eq(specs.id, t.line.specId))
    .innerJoin(items, eq(items.id, specs.itemId))
    .innerJoin(itemCategories, eq(itemCategories.id, items.categoryId))
    .innerJoin(partners, eq(partners.id, t.partnerId))
    .where(pendingDocumentsWhere(q.side, q))
    .groupBy(partners.id, itemCategories.id)
    // 取引先名はコード順（自動作成の束ね方 bundleForAutoCreate の並びと揃える）
    .orderBy(
      partnerOldest,
      sql`${partners.name} collate "C"`,
      asc(partners.id),
      asc(itemCategories.sortOrder),
      asc(itemCategories.name),
    );

  const [b] = await db
    .select({ count: sql<string>`count(*)`, oldestDate: sql<DateOnly | null>`min(${t.date})` })
    .from(t.doc)
    .where(pendingDocumentsWhere(q.side, { before: q.from }));

  return {
    rows: rows.map((r) => ({
      ...r,
      documentCount: Number(r.documentCount),
      taxExcluded: Number(r.taxExcluded),
      taxIncluded: Number(r.taxIncluded),
      unconfirmedCount: Number(r.unconfirmedCount),
    })),
    before: Number(b.count) === 0 ? null : { count: Number(b.count), oldestDate: b.oldestDate! },
  };
}

/** 束ねる伝票（期間・選んだ取引先・その取引先で選んだ区分の明細を持つ）の明細のうち単価 0 の数。選んでいない区分の明細も数える。ロックは取らない */
export async function countUnpricedLines(input: AutoCreateInput, db: Db = getDb()): Promise<number> {
  if (input.selections.length === 0) return 0;
  const t = SIDES[input.side];
  const bundled = db
    .selectDistinct({ id: t.doc.id })
    .from(t.doc)
    .innerJoin(t.line, eq(t.line.documentId, t.doc.id))
    .innerJoin(specs, eq(specs.id, t.line.specId))
    .innerJoin(items, eq(items.id, specs.itemId))
    .where(
      and(
        pendingDocumentsWhere(input.side, input),
        or(...input.selections.map((s) => and(eq(t.partnerId, s.partnerId), inArray(items.categoryId, s.categoryIds)))),
      ),
    );
  const [r] = await db
    .select({ count: sql<string>`count(*)` })
    .from(t.line)
    .where(and(eq(t.line.unitPrice, "0"), inArray(t.line.documentId, bundled)));
  return Number(r.count);
}
