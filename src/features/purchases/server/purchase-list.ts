// 責務: 仕入一覧の読み出し（取引ごと・明細ごと）。絞り込み・ページ送り・全ページの合計は SQL で。設計 2026-12-07-purchase-list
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
  not,
  or,
  sql,
  type SQL,
} from "drizzle-orm";

import { Decimal } from "@/core/decimal";
import { BASE_SPEC_NAME } from "@/features/masters";
import { getDb, type Db } from "@/platform/db/client";
import {
  itemCategories,
  items,
  partners,
  purchaseDocuments,
  purchaseLineAuxiliaries,
  purchaseLines,
  specs,
  units,
} from "@/platform/db/schema";

import {
  documentTotals,
  formatLineAmount,
  totalLines,
  weightStatus,
  type WeightStatus,
} from "../rules/purchase-amounts";
import {
  itemSpecLabel,
  lineCaption,
  partnerDetail,
  unitPriceLabel,
  type ListSummary,
  type PurchaseListFilter,
} from "../rules/purchase-list";

export const PAGE_SIZE = 50;

export type PurchaseDocumentRow = {
  id: string;
  documentNumber: string;
  purchaseDate: string;
  deliveryDate: string | null;
  partnerName: string | null;
  partnerDetail: string;
  /** 明細番号順 */
  details: { title: string; caption: string }[];
  totalLines: string[];
  weightStatus: WeightStatus;
  settled: boolean;
};
export type PurchaseLineRow = {
  id: string;
  documentId: string;
  documentNumber: string;
  purchaseDate: string;
  partnerName: string | null;
  itemLabel: string;
  caption: string;
  unitPrice: string;
  amount: string;
  weightStatus: WeightStatus;
  settled: boolean;
  /** 清算重量が未確定で、仕入先ごとの流れで開ける（在庫を仕入先で分ける区分）ときの仕入先・品目 */
  flow: { partnerId: string; itemId: string } | null;
};
export type ListPage<R> = { rows: R[]; hasNext: boolean; summary: ListSummary };

const isWeight = eq(itemCategories.pricingMode, "weight_settlement");
const unpriced = eq(purchaseLines.unitPrice, "0");

/** 外側の purchase_documents の取引に、条件に合う明細があるか */
export function lineExists(db: Db, ...conds: SQL[]) {
  return exists(
    db
      .select({ one: sql`1` })
      .from(purchaseLines)
      .innerJoin(specs, eq(specs.id, purchaseLines.specId))
      .innerJoin(items, eq(items.id, specs.itemId))
      .innerJoin(itemCategories, eq(itemCategories.id, items.categoryId))
      .where(and(eq(purchaseLines.documentId, purchaseDocuments.id), ...conds)),
  );
}

export const escapeLike = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

/** 取引の範囲と、取引ごと・明細ごとで共通の条件（purchase_documents と partners を参照する） */
function documentScope(db: Db, categoryId: string, f: PurchaseListFilter): SQL[] {
  const pattern = `%${escapeLike(f.q)}%`;
  return [
    eq(purchaseDocuments.kind, "purchase"),
    isNull(purchaseDocuments.voidedAt),
    gte(purchaseDocuments.purchaseDate, f.from),
    lte(purchaseDocuments.purchaseDate, f.to),
    lineExists(db, eq(items.categoryId, categoryId)),
    // 仕入先は取引の既定か、どれかの明細の仕入先（WinUI 版と同じ）
    ...(f.partnerId
      ? [or(eq(purchaseDocuments.partnerId, f.partnerId), lineExists(db, eq(purchaseLines.partnerId, f.partnerId)))!]
      : []),
    ...(f.settled === "settled" ? [isNotNull(purchaseDocuments.settlementUnitId)] : []),
    ...(f.settled === "unsettled" ? [isNull(purchaseDocuments.settlementUnitId)] : []),
    ...(f.q
      ? [
          or(
            ilike(purchaseDocuments.documentNumber, pattern),
            ilike(partners.name, pattern),
            ilike(purchaseDocuments.memo, pattern),
            ilike(purchaseDocuments.internalMemo, pattern),
            lineExists(db, or(ilike(purchaseLines.memo, pattern), ilike(purchaseLines.internalMemo, pattern))!),
          )!,
        ]
      : []),
  ];
}

function documentFilters(db: Db, f: PurchaseListFilter): SQL[] {
  const conds: SQL[] = [];
  if (f.weight === "not_applicable") conds.push(not(lineExists(db, isWeight)));
  if (f.weight === "unconfirmed") conds.push(lineExists(db, isWeight, isNull(purchaseLines.quantity)));
  if (f.weight === "confirmed")
    conds.push(lineExists(db, isWeight), not(lineExists(db, isWeight, isNull(purchaseLines.quantity))));
  if (f.unpriced) conds.push(lineExists(db, unpriced));
  return conds;
}

function lineFilters(f: PurchaseListFilter): SQL[] {
  const conds: SQL[] = [];
  if (f.weight === "not_applicable") conds.push(eq(itemCategories.pricingMode, "standard"));
  if (f.weight === "unconfirmed") conds.push(isWeight, isNull(purchaseLines.quantity));
  if (f.weight === "confirmed") conds.push(isWeight, isNotNull(purchaseLines.quantity));
  if (f.unpriced) conds.push(unpriced);
  return conds;
}

/** 金額は確定の明細だけを税区分で足す。件数の数え方は呼ぶ側 */
export const amountSums = {
  taxExcluded: sql<string>`coalesce(sum(${purchaseLines.lineAmount}) filter (where ${purchaseLines.unitPriceTaxMode} = 'exclusive'), 0)`,
  taxIncluded: sql<string>`coalesce(sum(${purchaseLines.lineAmount}) filter (where ${purchaseLines.unitPriceTaxMode} = 'inclusive'), 0)`,
};
// count・sum は bigint / numeric なので文字列で届く
const toSummary = (r: { count: string; unconfirmedCount: string; taxExcluded: string; taxIncluded: string }) => ({
  count: Number(r.count),
  unconfirmedCount: Number(r.unconfirmedCount),
  taxExcluded: Number(r.taxExcluded),
  taxIncluded: Number(r.taxIncluded),
});

export const lineFields = {
  id: purchaseLines.id,
  documentId: purchaseLines.documentId,
  pricingMode: itemCategories.pricingMode,
  usesSpecs: itemCategories.usesSpecs,
  itemName: items.name,
  specName: specs.name,
  isBase: specs.isBase,
  unitName: units.name,
  grossQuantity: purchaseLines.grossQuantity,
  quantity: purchaseLines.quantity,
  unitPrice: purchaseLines.unitPrice,
  unitPriceTaxMode: purchaseLines.unitPriceTaxMode,
  lineAmount: purchaseLines.lineAmount,
};
type LineData = {
  id: string;
  pricingMode: "standard" | "weight_settlement";
  usesSpecs: boolean;
  itemName: string;
  specName: string;
  isBase: boolean;
  unitName: string;
  grossQuantity: string | null;
  quantity: string | null;
};

const decOrNull = (s: string | null) => (s === null ? null : Decimal.parse(s));

export async function readAuxiliaries(db: Db, lineIds: string[]) {
  return lineIds.length === 0
    ? []
    : db
        .select({
          lineId: purchaseLineAuxiliaries.lineId,
          name: purchaseLineAuxiliaries.name,
          unitName: purchaseLineAuxiliaries.unitName,
          quantity: purchaseLineAuxiliaries.quantity,
        })
        .from(purchaseLineAuxiliaries)
        .where(inArray(purchaseLineAuxiliaries.lineId, lineIds))
        .orderBy(asc(purchaseLineAuxiliaries.lineId), asc(purchaseLineAuxiliaries.name));
}

/** 品目：規格（規格を使わない区分・裏の規格は品目だけ） */
export const specTitle = (l: { usesSpecs: boolean; isBase: boolean; itemName: string; specName: string }) =>
  itemSpecLabel(l.itemName, l.usesSpecs && !l.isBase && l.specName !== BASE_SPEC_NAME ? l.specName : null);

export function describeLine(l: LineData, auxiliaries: Awaited<ReturnType<typeof readAuxiliaries>>) {
  return {
    title: specTitle(l),
    caption: lineCaption({
      pricingMode: l.pricingMode,
      unitName: l.unitName,
      grossQuantity: decOrNull(l.grossQuantity),
      quantity: decOrNull(l.quantity),
      auxiliaries: auxiliaries
        .filter((a) => a.lineId === l.id)
        .map((a) => ({ name: a.name, unitName: a.unitName, quantity: Decimal.parse(a.quantity) })),
    }),
  };
}

export const offset = (page: number) => (page - 1) * PAGE_SIZE;

export async function listPurchaseDocuments(
  categoryId: string,
  filter: PurchaseListFilter,
  db: Db = getDb(),
): Promise<ListPage<PurchaseDocumentRow>> {
  const where = and(...documentScope(db, categoryId, filter), ...documentFilters(db, filter));
  // 金額は未確定の明細がひとつも無い取引だけを足す（WinUI 版 PurchaseListPage SumConfirmed）
  const perDoc = db
    .select({
      unconfirmed: sql<boolean>`bool_or(${purchaseLines.lineAmount} is null)`.as("unconfirmed"),
      taxExcluded: amountSums.taxExcluded.as("tax_excluded"),
      taxIncluded: amountSums.taxIncluded.as("tax_included"),
    })
    .from(purchaseDocuments)
    .leftJoin(partners, eq(partners.id, purchaseDocuments.partnerId))
    .innerJoin(purchaseLines, eq(purchaseLines.documentId, purchaseDocuments.id))
    .where(where)
    .groupBy(purchaseDocuments.id)
    .as("d");
  const [docs, [summary]] = await Promise.all([
    db
      .select({
        id: purchaseDocuments.id,
        documentNumber: purchaseDocuments.documentNumber,
        purchaseDate: purchaseDocuments.purchaseDate,
        deliveryDate: purchaseDocuments.deliveryDate,
        partnerName: partners.name,
        phone: partners.phone,
        postalCode: partners.postalCode,
        address: partners.address,
        settlementUnitId: purchaseDocuments.settlementUnitId,
      })
      .from(purchaseDocuments)
      .leftJoin(partners, eq(partners.id, purchaseDocuments.partnerId))
      .where(where)
      .orderBy(desc(purchaseDocuments.purchaseDate), desc(purchaseDocuments.documentNumber))
      .limit(PAGE_SIZE + 1)
      .offset(offset(filter.page)),
    db
      .select({
        count: sql<string>`count(*)`,
        unconfirmedCount: sql<string>`count(*) filter (where ${perDoc.unconfirmed})`,
        taxExcluded: sql<string>`coalesce(sum(${perDoc.taxExcluded}) filter (where not ${perDoc.unconfirmed}), 0)`,
        taxIncluded: sql<string>`coalesce(sum(${perDoc.taxIncluded}) filter (where not ${perDoc.unconfirmed}), 0)`,
      })
      .from(perDoc),
  ]);

  const shown = docs.slice(0, PAGE_SIZE);
  const lines =
    shown.length === 0
      ? []
      : await db
          .select(lineFields)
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
      id: d.id,
      documentNumber: d.documentNumber,
      purchaseDate: d.purchaseDate,
      deliveryDate: d.deliveryDate,
      partnerName: d.partnerName,
      partnerDetail: partnerDetail(d),
      details: ls.map((l) => describeLine(l, auxiliaries)),
      totalLines: totalLines(documentTotals(ls)),
      weightStatus: weightStatus(ls.map((l) => ({ pricingMode: l.pricingMode, quantity: decOrNull(l.quantity) }))),
      settled: d.settlementUnitId !== null,
    };
  });
  return { rows, hasNext: docs.length > PAGE_SIZE, summary: toSummary(summary) };
}

export async function listPurchaseLines(
  categoryId: string,
  filter: PurchaseListFilter,
  db: Db = getDb(),
): Promise<ListPage<PurchaseLineRow>> {
  const where = and(...documentScope(db, categoryId, filter), ...lineFilters(filter));
  const [lines, [summary]] = await Promise.all([
    db
      .select({
        ...lineFields,
        documentNumber: purchaseDocuments.documentNumber,
        purchaseDate: purchaseDocuments.purchaseDate,
        partnerName: partners.name,
        settlementUnitId: purchaseDocuments.settlementUnitId,
        linePartnerId: purchaseLines.partnerId,
        itemId: items.id,
        splitInventoryBySupplier: itemCategories.splitInventoryBySupplier,
        categorySuspended: itemCategories.isSuspended,
      })
      .from(purchaseLines)
      .innerJoin(purchaseDocuments, eq(purchaseDocuments.id, purchaseLines.documentId))
      .leftJoin(partners, eq(partners.id, purchaseDocuments.partnerId))
      .innerJoin(specs, eq(specs.id, purchaseLines.specId))
      .innerJoin(items, eq(items.id, specs.itemId))
      .innerJoin(units, eq(units.id, items.unitId))
      .innerJoin(itemCategories, eq(itemCategories.id, items.categoryId))
      .where(where)
      .orderBy(desc(purchaseDocuments.purchaseDate), desc(purchaseDocuments.documentNumber), asc(purchaseLines.lineNo))
      .limit(PAGE_SIZE + 1)
      .offset(offset(filter.page)),
    // 明細の数え方で、同じ結合・条件の全ページ分
    db
      .select({
        count: sql<string>`count(*)`,
        unconfirmedCount: sql<string>`count(*) filter (where ${purchaseLines.lineAmount} is null)`,
        ...amountSums,
      })
      .from(purchaseLines)
      .innerJoin(purchaseDocuments, eq(purchaseDocuments.id, purchaseLines.documentId))
      .leftJoin(partners, eq(partners.id, purchaseDocuments.partnerId))
      .innerJoin(specs, eq(specs.id, purchaseLines.specId))
      .innerJoin(items, eq(items.id, specs.itemId))
      .innerJoin(units, eq(units.id, items.unitId))
      .innerJoin(itemCategories, eq(itemCategories.id, items.categoryId))
      .where(where),
  ]);

  const shown = lines.slice(0, PAGE_SIZE);
  const auxiliaries = await readAuxiliaries(
    db,
    shown.map((l) => l.id),
  );
  const rows = shown.map((l) => {
    const { title, caption } = describeLine(l, auxiliaries);
    const status = weightStatus([{ pricingMode: l.pricingMode, quantity: decOrNull(l.quantity) }]);
    return {
      id: l.id,
      documentId: l.documentId,
      documentNumber: l.documentNumber,
      purchaseDate: l.purchaseDate,
      partnerName: l.partnerName,
      itemLabel: title,
      caption,
      unitPrice: unitPriceLabel(Decimal.parse(l.unitPrice)),
      amount: formatLineAmount(l.lineAmount, l.unitPriceTaxMode),
      weightStatus: status,
      settled: l.settlementUnitId !== null,
      flow:
        status === "unconfirmed" && l.splitInventoryBySupplier && !l.categorySuspended && l.linePartnerId
          ? { partnerId: l.linePartnerId, itemId: l.itemId }
          : null,
    };
  });
  return { rows, hasNext: lines.length > PAGE_SIZE, summary: toSummary(summary) };
}

/** 仕入先（自社を除く）。利用停止も含む（絞り込みの候補）。名前順 */
export async function listPurchaseSuppliers(db: Db = getDb()): Promise<{ id: string; name: string }[]> {
  return db
    .select({ id: partners.id, name: partners.name })
    .from(partners)
    .where(and(eq(partners.isSupplier, true), eq(partners.isSystemCompany, false)))
    .orderBy(asc(partners.name));
}
