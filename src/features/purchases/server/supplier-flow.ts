// 責務: 仕入先ごとの流れの読み出し（選択肢・仕入の明細・販売の明細・合計）。設計 2026-12-09-supplier-flow §4.2–§4.4
import "server-only";

import { and, asc, eq, gte, inArray, isNull, lte, sql } from "drizzle-orm";

import { Decimal } from "@/core/decimal";
import { readStatusResetWarning } from "@/features/settlements";
import { getDb, type Db } from "@/platform/db/client";
import {
  itemCategories,
  items,
  partners,
  purchaseDocuments,
  purchaseLineAuxiliaries,
  purchaseLines,
  salesDocuments,
  salesLines,
  specs,
} from "@/platform/db/schema";

import { FLOW_ROW_LIMIT, type SupplierFlowFilter } from "../rules/supplier-flow";

import { readLinkedSales, type LinkedSale } from "./line-allocations";
import { amountSums, specTitle } from "./purchase-list";

export type FlowPurchaseRow = {
  documentId: string;
  version: number;
  lineId: string;
  purchaseDate: string;
  number: string;
  specLabel: string;
  grossQuantity: string | null;
  /** null は清算重量が未確定 */
  quantity: string | null;
  unitPrice: string;
  lineAmount: number | null;
  unitPriceTaxMode: "exclusive" | "inclusive";
  /** 支払に入っている（直せない） */
  paid: boolean;
  /** 清算重量・単価を直す前に要精算の確認を出すか（仕入詳細の保存と同じ判定。所属する支払の交付・決済・入出金） */
  statusResetWarning: boolean;
  /** 確定済み（在庫と紐づけの候補から消えている） */
  fixed: boolean;
  /** 紐づいている販売（取り消していないもの） */
  linkedSales: LinkedSale[];
  /** 紐づいた販売の kg の合計 */
  allocatedQuantity: string;
  /** 付帯数量（振り分けで区分ごとに分ける。数量は末尾の 0 を落とした文字列） */
  auxiliaries: { typeId: string; name: string; unitName: string; quantity: string }[];
};
export type FlowSaleRow = {
  lineId: string;
  salesDate: string;
  number: string;
  customerName: string;
  specLabel: string;
  quantity: string;
  unitPrice: string;
};
export type SupplierFlow = {
  purchases: FlowPurchaseRow[];
  purchaseTotals: {
    gross: string;
    settled: string;
    taxExcluded: number;
    taxIncluded: number;
    unsettledCount: number;
  };
  sales: FlowSaleRow[];
  salesTotal: string;
  truncated: boolean;
};

/** 対象の区分: 重量清算・生産者分割 ON・利用停止でない */
const flowCategory = and(
  eq(itemCategories.pricingMode, "weight_settlement"),
  eq(itemCategories.splitInventoryBySupplier, true),
  eq(itemCategories.isSuspended, false),
);

const key = (s: string) => Decimal.parse(s).toKey();
const keyOrNull = (s: string | null) => (s === null ? null : key(s));
const specFields = {
  usesSpecs: itemCategories.usesSpecs,
  isBase: specs.isBase,
  itemName: items.name,
  specName: specs.name,
};

/** 仕入先は対象の区分の仕入で使ったもの（名前順）、品目は対象の区分のもの（区分・品目の並び） */
export async function listFlowChoices(db: Db = getDb()): Promise<{
  partners: { id: string; name: string }[];
  items: { id: string; name: string; categoryId: string; categoryName: string }[];
}> {
  const [partnerRows, itemRows] = await Promise.all([
    db
      .selectDistinct({ id: partners.id, name: partners.name })
      .from(purchaseLines)
      .innerJoin(purchaseDocuments, eq(purchaseDocuments.id, purchaseLines.documentId))
      .innerJoin(partners, eq(partners.id, purchaseLines.partnerId))
      .innerJoin(specs, eq(specs.id, purchaseLines.specId))
      .innerJoin(items, eq(items.id, specs.itemId))
      .innerJoin(itemCategories, eq(itemCategories.id, items.categoryId))
      .where(and(eq(purchaseDocuments.kind, "purchase"), flowCategory))
      .orderBy(asc(partners.name), asc(partners.id)),
    db
      .select({ id: items.id, name: items.name, categoryId: items.categoryId, categoryName: itemCategories.name })
      .from(items)
      .innerJoin(itemCategories, eq(itemCategories.id, items.categoryId))
      .where(flowCategory)
      .orderBy(asc(itemCategories.sortOrder), asc(itemCategories.name), asc(items.sortOrder), asc(items.name)),
  ]);
  return { partners: partnerRows, items: itemRows };
}

type FlowQuery = SupplierFlowFilter & { partnerId: string; itemId: string };

export async function readSupplierFlow(f: FlowQuery, db: Db = getDb()): Promise<SupplierFlow> {
  const purchaseWhere = and(
    eq(purchaseDocuments.kind, "purchase"),
    isNull(purchaseDocuments.voidedAt),
    gte(purchaseDocuments.purchaseDate, f.from),
    lte(purchaseDocuments.purchaseDate, f.to),
    eq(purchaseLines.partnerId, f.partnerId),
    eq(specs.itemId, f.itemId),
  );
  // shortcut: 販売の機能が無いので purchases に置く。販売の機能を作るときに移す
  const salesWhere = and(
    isNull(salesDocuments.voidedAt),
    gte(salesDocuments.salesDate, f.from),
    lte(salesDocuments.salesDate, f.to),
    eq(salesLines.sourcePartnerId, f.partnerId),
    eq(specs.itemId, f.itemId),
  );

  const [purchaseRows, [pt], saleRows, [st]] = await Promise.all([
    db
      .select({
        documentId: purchaseDocuments.id,
        version: purchaseDocuments.version,
        lineId: purchaseLines.id,
        purchaseDate: purchaseDocuments.purchaseDate,
        number: purchaseDocuments.documentNumber,
        ...specFields,
        grossQuantity: purchaseLines.grossQuantity,
        quantity: purchaseLines.quantity,
        unitPrice: purchaseLines.unitPrice,
        lineAmount: purchaseLines.lineAmount,
        unitPriceTaxMode: purchaseLines.unitPriceTaxMode,
        settlementUnitId: purchaseDocuments.settlementUnitId,
        fixedAt: purchaseLines.fixedAt,
      })
      .from(purchaseLines)
      .innerJoin(purchaseDocuments, eq(purchaseDocuments.id, purchaseLines.documentId))
      .innerJoin(specs, eq(specs.id, purchaseLines.specId))
      .innerJoin(items, eq(items.id, specs.itemId))
      .innerJoin(itemCategories, eq(itemCategories.id, items.categoryId))
      .where(purchaseWhere)
      .orderBy(asc(purchaseDocuments.purchaseDate), asc(purchaseDocuments.documentNumber), asc(purchaseLines.lineNo))
      .limit(FLOW_ROW_LIMIT + 1),
    // 清算重量・金額は確定の明細だけ（未確定は NULL なので sum が飛ばす）。numeric・bigint は文字列で届く
    db
      .select({
        gross: sql<string>`coalesce(sum(${purchaseLines.grossQuantity}), 0)`,
        settled: sql<string>`coalesce(sum(${purchaseLines.quantity}), 0)`,
        ...amountSums,
        unsettledCount: sql<string>`count(*) filter (where ${purchaseLines.quantity} is null)`,
      })
      .from(purchaseLines)
      .innerJoin(purchaseDocuments, eq(purchaseDocuments.id, purchaseLines.documentId))
      .innerJoin(specs, eq(specs.id, purchaseLines.specId))
      .where(purchaseWhere),
    db
      .select({
        lineId: salesLines.id,
        salesDate: salesDocuments.salesDate,
        number: salesDocuments.documentNumber,
        customerName: partners.name,
        ...specFields,
        quantity: salesLines.quantity,
        unitPrice: salesLines.unitPrice,
      })
      .from(salesLines)
      .innerJoin(salesDocuments, eq(salesDocuments.id, salesLines.documentId))
      .innerJoin(partners, eq(partners.id, salesDocuments.customerId))
      .innerJoin(specs, eq(specs.id, salesLines.specId))
      .innerJoin(items, eq(items.id, specs.itemId))
      .innerJoin(itemCategories, eq(itemCategories.id, items.categoryId))
      .where(salesWhere)
      .orderBy(asc(salesDocuments.salesDate), asc(salesDocuments.documentNumber), asc(salesLines.lineNo))
      .limit(FLOW_ROW_LIMIT + 1),
    db
      .select({ quantity: sql<string>`coalesce(sum(${salesLines.quantity}), 0)` })
      .from(salesLines)
      .innerJoin(salesDocuments, eq(salesDocuments.id, salesLines.documentId))
      .innerJoin(specs, eq(specs.id, salesLines.specId))
      .where(salesWhere),
  ]);

  const shown = purchaseRows.slice(0, FLOW_ROW_LIMIT);
  const shownIds = shown.map((r) => r.lineId);
  const unitIds = [...new Set(shown.flatMap((r) => (r.settlementUnitId ? [r.settlementUnitId] : [])))];
  const [linked, auxiliaries, warnings] = await Promise.all([
    readLinkedSales(db, shownIds),
    shownIds.length === 0
      ? []
      : db.select().from(purchaseLineAuxiliaries).where(inArray(purchaseLineAuxiliaries.lineId, shownIds)),
    Promise.all(unitIds.map(async (id) => [id, await readStatusResetWarning(db, id)] as const)).then(
      (es) => new Map(es),
    ),
  ]);
  return {
    purchases: shown.map((r) => {
      const linkedSales = linked.get(r.lineId) ?? [];
      return {
        documentId: r.documentId,
        version: r.version,
        lineId: r.lineId,
        purchaseDate: r.purchaseDate,
        number: r.number,
        specLabel: specTitle(r),
        grossQuantity: keyOrNull(r.grossQuantity),
        quantity: keyOrNull(r.quantity),
        unitPrice: key(r.unitPrice),
        lineAmount: r.lineAmount,
        unitPriceTaxMode: r.unitPriceTaxMode,
        paid: r.settlementUnitId !== null,
        statusResetWarning: r.settlementUnitId !== null && warnings.get(r.settlementUnitId) === true,
        fixed: r.fixedAt !== null,
        linkedSales,
        allocatedQuantity: linkedSales.reduce((sum, s) => sum.add(Decimal.parse(s.quantity)), Decimal.ZERO).toKey(),
        auxiliaries: auxiliaries
          .filter((a) => a.lineId === r.lineId)
          .map((a) => ({
            typeId: a.auxiliaryQuantityTypeId,
            name: a.name,
            unitName: a.unitName,
            quantity: key(a.quantity),
          })),
      };
    }),
    purchaseTotals: {
      gross: key(pt.gross),
      settled: key(pt.settled),
      taxExcluded: Number(pt.taxExcluded),
      taxIncluded: Number(pt.taxIncluded),
      unsettledCount: Number(pt.unsettledCount),
    },
    sales: saleRows.slice(0, FLOW_ROW_LIMIT).map((r) => ({
      lineId: r.lineId,
      salesDate: r.salesDate,
      number: r.number,
      customerName: r.customerName,
      specLabel: specTitle(r),
      quantity: key(r.quantity),
      unitPrice: key(r.unitPrice),
    })),
    salesTotal: key(st.quantity),
    truncated: purchaseRows.length > FLOW_ROW_LIMIT || saleRows.length > FLOW_ROW_LIMIT,
  };
}
