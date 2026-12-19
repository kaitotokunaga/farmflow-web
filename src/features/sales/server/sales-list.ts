// 責務: 販売一覧の読み出し（取引ごと・明細ごと）。絞り込み・ページ送り・全ページの合計は SQL で。設計 2026-12-11-sales-list
import "server-only";

import {
  and,
  asc,
  desc,
  eq,
  exists,
  ilike,
  inArray,
  isNotNull,
  isNull,
  lte,
  gte,
  or,
  sql,
  type SQL,
} from "drizzle-orm";

import { Decimal } from "@/core/decimal";
import { documentTotals, formatLineAmount, totalLines } from "@/core/document-amounts";
import { escapeLike, itemSpecLabel, partnerDetail, unitPriceLabel, type ListSummary } from "@/core/list-query";
import { BASE_SPEC_NAME } from "@/features/masters";
import { getDb, type Db } from "@/platform/db/client";
import {
  itemCategories,
  items,
  partners,
  purchaseLines,
  salesDocuments,
  salesLineAllocations,
  salesLineAuxiliaries,
  salesLines,
  settlementUnits,
  specs,
  units,
} from "@/platform/db/schema";

import { salesLineCaption } from "@/core/line-caption";

import {
  documentDetailTitle,
  supplierNames,
  surchargeCaption,
  type SalesListFilter,
  type ShippingStatus,
} from "../rules/sales-list";

export const PAGE_SIZE = 50;

export type SalesDocumentRow = {
  id: string;
  version: number;
  documentNumber: string;
  salesDate: string;
  customerName: string;
  customerDetail: string;
  /** 明細番号順 */
  details: { title: string; caption: string }[];
  totalLines: string[];
  shippingStatus: ShippingStatus;
  /** 請求に入っている（算入済み） */
  invoiced: boolean;
};
export type SalesLineRow = {
  id: string;
  documentId: string;
  version: number;
  lineNo: number;
  salesDate: string;
  customerName: string;
  supplier: string;
  title: string;
  caption: string;
  unitPrice: string;
  surcharge: string | null;
  amount: string;
  shippingStatus: ShippingStatus;
  invoiced: boolean;
};
export type ListPage<R> = { rows: R[]; hasNext: boolean; summary: ListSummary };

const unpriced = eq(salesLines.unitPrice, "0");
/** 画面に出す規格か（規格を使う区分の、裏でない規格だけ。仕入と同じ規則） */
const visibleSpecName = sql`${itemCategories.usesSpecs} and not ${specs.isBase} and ${specs.name} <> ${BASE_SPEC_NAME}`;

/** 外側の sales_documents の取引に、条件に合う明細があるか */
function lineExists(db: Db, ...conds: SQL[]) {
  return exists(
    db
      .select({ one: sql`1` })
      .from(salesLines)
      .innerJoin(specs, eq(specs.id, salesLines.specId))
      .innerJoin(items, eq(items.id, specs.itemId))
      .innerJoin(itemCategories, eq(itemCategories.id, items.categoryId))
      .where(and(eq(salesLines.documentId, salesDocuments.id), ...conds)),
  );
}

/** 取引の項（販売番号・得意先・メモ・内部メモ・請求番号） */
const documentTerms = (pattern: string) => [
  ilike(salesDocuments.documentNumber, pattern),
  ilike(partners.name, pattern),
  ilike(salesDocuments.memo, pattern),
  ilike(salesDocuments.internalMemo, pattern),
  ilike(settlementUnits.unitNumber, pattern),
];
/** 明細の項（品目名・規格名・メモ・内部メモ）。specs・items・itemCategories・salesLines を参照する */
const lineTerms = (pattern: string) => [
  ilike(items.name, pattern),
  and(visibleSpecName, ilike(specs.name, pattern))!,
  ilike(salesLines.memo, pattern),
  ilike(salesLines.internalMemo, pattern),
  ilike(salesLines.surchargeName, pattern),
];

/** キーワード（取引の項か、明細の項のどれかに当たれば、その取引の全明細。仕入一覧と同じ）。取引ごと・明細ごとで共通 */
function keywordClause(db: Db, f: SalesListFilter) {
  const pattern = `%${escapeLike(f.q)}%`;
  return or(...documentTerms(pattern), lineExists(db, or(...lineTerms(pattern))!))!;
}

/** 取引ごと・明細ごとで共通の条件（sales_documents・partners・settlement_units を参照する） */
function commonScope(f: SalesListFilter): SQL[] {
  return [
    isNull(salesDocuments.voidedAt),
    gte(salesDocuments.salesDate, f.from),
    lte(salesDocuments.salesDate, f.to),
    ...(f.customerId ? [eq(salesDocuments.customerId, f.customerId)] : []),
    ...(f.shipping ? [eq(salesDocuments.shippingStatus, f.shipping)] : []),
    ...(f.settled === "settled" ? [isNotNull(salesDocuments.settlementUnitId)] : []),
    ...(f.settled === "unsettled" ? [isNull(salesDocuments.settlementUnitId)] : []),
  ];
}

function documentWhere(db: Db, f: SalesListFilter) {
  return and(
    ...commonScope(f),
    ...(f.unpriced ? [lineExists(db, unpriced)] : []),
    ...(f.q ? [keywordClause(db, f)] : []),
  );
}

function lineWhere(db: Db, f: SalesListFilter) {
  return and(...commonScope(f), ...(f.unpriced ? [unpriced] : []), ...(f.q ? [keywordClause(db, f)] : []));
}

// count・sum は bigint / numeric なので文字列で届く
const toSummary = (r: { count: string; taxExcluded: string; taxIncluded: string }): ListSummary => ({
  count: Number(r.count),
  unconfirmedCount: 0,
  taxExcluded: Number(r.taxExcluded),
  taxIncluded: Number(r.taxIncluded),
});
const summaryFields = {
  taxExcluded: sql<string>`coalesce(sum(${salesLines.lineAmount}) filter (where ${salesLines.unitPriceTaxMode} = 'exclusive'), 0)`,
  taxIncluded: sql<string>`coalesce(sum(${salesLines.lineAmount}) filter (where ${salesLines.unitPriceTaxMode} = 'inclusive'), 0)`,
};

const lineFields = {
  id: salesLines.id,
  documentId: salesLines.documentId,
  lineNo: salesLines.lineNo,
  sourcePartnerId: salesLines.sourcePartnerId,
  itemName: items.name,
  specName: specs.name,
  isBase: specs.isBase,
  usesSpecs: itemCategories.usesSpecs,
  unitName: units.name,
  quantity: salesLines.quantity,
  unitPrice: salesLines.unitPrice,
  unitPriceTaxMode: salesLines.unitPriceTaxMode,
  lineAmount: salesLines.lineAmount,
};

/** 販売の明細の「品目：規格」（規格を使わない区分・裏の規格は品目だけ）。受注も同じ書き方 */
export const specTitle = (l: { usesSpecs: boolean; isBase: boolean; itemName: string; specName: string }) =>
  itemSpecLabel(l.itemName, l.usesSpecs && !l.isBase && l.specName !== BASE_SPEC_NAME ? l.specName : null);

const offset = (page: number) => (page - 1) * PAGE_SIZE;

/** 明細の取得に必要な結合（取引とは別に、明細の行の表示用） */
const linesWithItem = (db: Db) =>
  db
    .select(lineFields)
    .from(salesLines)
    .innerJoin(specs, eq(specs.id, salesLines.specId))
    .innerJoin(items, eq(items.id, specs.itemId))
    .innerJoin(units, eq(units.id, items.unitId))
    .innerJoin(itemCategories, eq(itemCategories.id, items.categoryId));

async function captions(db: Db, lines: { id: string; unitName: string; quantity: string }[]) {
  const ids = lines.map((l) => l.id);
  const aux =
    ids.length === 0
      ? []
      : await db
          .select({
            lineId: salesLineAuxiliaries.lineId,
            name: salesLineAuxiliaries.name,
            unitName: salesLineAuxiliaries.unitName,
            quantity: salesLineAuxiliaries.quantity,
          })
          .from(salesLineAuxiliaries)
          .where(inArray(salesLineAuxiliaries.lineId, ids))
          .orderBy(asc(salesLineAuxiliaries.lineId), asc(salesLineAuxiliaries.name));
  return new Map(
    lines.map((l) => [
      l.id,
      salesLineCaption({
        unitName: l.unitName,
        quantity: Decimal.parse(l.quantity),
        auxiliaries: aux
          .filter((a) => a.lineId === l.id)
          .map((a) => ({ name: a.name, unitName: a.unitName, quantity: Decimal.parse(a.quantity) })),
      }),
    ]),
  );
}

/** 明細ごとの仕入先の名前: 紐づけた仕入の仕入先（紐づけ順）、無ければ仕入元の名前 */
async function suppliers(db: Db, lines: { id: string; sourcePartnerId: string | null }[]) {
  const ids = lines.map((l) => l.id);
  if (ids.length === 0) return new Map<string, string[]>();
  const allocated = await db
    .select({ lineId: salesLineAllocations.salesLineId, name: partners.name })
    .from(salesLineAllocations)
    .innerJoin(purchaseLines, eq(purchaseLines.id, salesLineAllocations.purchaseLineId))
    .innerJoin(partners, eq(partners.id, purchaseLines.partnerId))
    .where(inArray(salesLineAllocations.salesLineId, ids))
    .orderBy(asc(salesLineAllocations.salesLineId), asc(salesLineAllocations.sortOrder));
  const sourceIds = lines.filter((l) => l.sourcePartnerId).map((l) => l.sourcePartnerId!);
  const sources =
    sourceIds.length === 0
      ? []
      : await db.select({ id: partners.id, name: partners.name }).from(partners).where(inArray(partners.id, sourceIds));
  return new Map(
    lines.map((l) => {
      const linked = allocated.filter((a) => a.lineId === l.id).map((a) => a.name);
      const source = sources.find((s) => s.id === l.sourcePartnerId)?.name;
      return [l.id, linked.length > 0 ? linked : source ? [source] : []];
    }),
  );
}

export async function listSalesDocuments(
  filter: SalesListFilter,
  db: Db = getDb(),
): Promise<ListPage<SalesDocumentRow>> {
  const where = documentWhere(db, filter);
  const [docs, [summary]] = await Promise.all([
    db
      .select({
        id: salesDocuments.id,
        version: salesDocuments.version,
        documentNumber: salesDocuments.documentNumber,
        salesDate: salesDocuments.salesDate,
        customerName: partners.name,
        phone: partners.phone,
        postalCode: partners.postalCode,
        address: partners.address,
        shippingStatus: salesDocuments.shippingStatus,
        settlementUnitId: salesDocuments.settlementUnitId,
      })
      .from(salesDocuments)
      .innerJoin(partners, eq(partners.id, salesDocuments.customerId))
      .leftJoin(settlementUnits, eq(settlementUnits.id, salesDocuments.settlementUnitId))
      .where(where)
      .orderBy(desc(salesDocuments.salesDate), desc(salesDocuments.documentNumber))
      .limit(PAGE_SIZE + 1)
      .offset(offset(filter.page)),
    db
      .select({ count: sql<string>`count(distinct ${salesDocuments.id})`, ...summaryFields })
      .from(salesDocuments)
      .innerJoin(partners, eq(partners.id, salesDocuments.customerId))
      .leftJoin(settlementUnits, eq(settlementUnits.id, salesDocuments.settlementUnitId))
      .leftJoin(salesLines, eq(salesLines.documentId, salesDocuments.id))
      .where(where),
  ]);

  const shown = docs.slice(0, PAGE_SIZE);
  const lines =
    shown.length === 0
      ? []
      : await linesWithItem(db)
          .where(
            inArray(
              salesLines.documentId,
              shown.map((d) => d.id),
            ),
          )
          .orderBy(asc(salesLines.lineNo));
  const [caption, supplier] = await Promise.all([captions(db, lines), suppliers(db, lines)]);
  const rows = shown.map((d) => {
    const ls = lines.filter((l) => l.documentId === d.id);
    return {
      id: d.id,
      version: d.version,
      documentNumber: d.documentNumber,
      salesDate: d.salesDate,
      customerName: d.customerName,
      customerDetail: partnerDetail(d),
      details: ls.map((l) => ({
        title: documentDetailTitle(supplier.get(l.id)!, specTitle(l)),
        caption: caption.get(l.id)!,
      })),
      totalLines: totalLines(documentTotals(ls)),
      shippingStatus: d.shippingStatus,
      invoiced: d.settlementUnitId !== null,
    };
  });
  return { rows, hasNext: docs.length > PAGE_SIZE, summary: toSummary(summary) };
}

export async function listSalesLines(filter: SalesListFilter, db: Db = getDb()): Promise<ListPage<SalesLineRow>> {
  const where = lineWhere(db, filter);
  const [lines, [summary]] = await Promise.all([
    db
      .select({
        ...lineFields,
        surchargeName: salesLines.surchargeName,
        surchargeUnitPrice: salesLines.surchargeUnitPrice,
        version: salesDocuments.version,
        salesDate: salesDocuments.salesDate,
        customerName: partners.name,
        shippingStatus: salesDocuments.shippingStatus,
        settlementUnitId: salesDocuments.settlementUnitId,
      })
      .from(salesLines)
      .innerJoin(salesDocuments, eq(salesDocuments.id, salesLines.documentId))
      .innerJoin(partners, eq(partners.id, salesDocuments.customerId))
      .leftJoin(settlementUnits, eq(settlementUnits.id, salesDocuments.settlementUnitId))
      .innerJoin(specs, eq(specs.id, salesLines.specId))
      .innerJoin(items, eq(items.id, specs.itemId))
      .innerJoin(units, eq(units.id, items.unitId))
      .innerJoin(itemCategories, eq(itemCategories.id, items.categoryId))
      .where(where)
      .orderBy(desc(salesDocuments.salesDate), desc(salesDocuments.documentNumber), asc(salesLines.lineNo))
      .limit(PAGE_SIZE + 1)
      .offset(offset(filter.page)),
    db
      .select({ count: sql<string>`count(*)`, ...summaryFields })
      .from(salesLines)
      .innerJoin(salesDocuments, eq(salesDocuments.id, salesLines.documentId))
      .innerJoin(partners, eq(partners.id, salesDocuments.customerId))
      .leftJoin(settlementUnits, eq(settlementUnits.id, salesDocuments.settlementUnitId))
      .innerJoin(specs, eq(specs.id, salesLines.specId))
      .innerJoin(items, eq(items.id, specs.itemId))
      .innerJoin(itemCategories, eq(itemCategories.id, items.categoryId))
      .where(where),
  ]);

  const shown = lines.slice(0, PAGE_SIZE);
  const [caption, supplier] = await Promise.all([captions(db, shown), suppliers(db, shown)]);
  const rows = shown.map((l) => ({
    id: l.id,
    documentId: l.documentId,
    version: l.version,
    lineNo: l.lineNo,
    salesDate: l.salesDate,
    customerName: l.customerName,
    supplier: supplierNames(supplier.get(l.id)!),
    title: specTitle(l),
    caption: caption.get(l.id)!,
    unitPrice: unitPriceLabel(Decimal.parse(l.unitPrice)),
    surcharge: surchargeCaption({ name: l.surchargeName, unitPrice: l.surchargeUnitPrice }),
    amount: formatLineAmount(l.lineAmount, l.unitPriceTaxMode),
    shippingStatus: l.shippingStatus,
    invoiced: l.settlementUnitId !== null,
  }));
  return { rows, hasNext: lines.length > PAGE_SIZE, summary: toSummary(summary) };
}

/** 取り消していない販売に出てくる得意先。名前順 */
export async function listSalesCustomers(db: Db = getDb()): Promise<{ id: string; name: string }[]> {
  return db
    .selectDistinct({ id: partners.id, name: partners.name })
    .from(salesDocuments)
    .innerJoin(partners, eq(partners.id, salesDocuments.customerId))
    .where(isNull(salesDocuments.voidedAt))
    .orderBy(asc(partners.name), asc(partners.id));
}
