// 責務: 販売の読み出し（詳細の画面の値）。区分・規格・得意先・仕入先・税率・加算・付帯・単価の改定・在庫の残り・既存の伝票と紐づけ。設計 §5.2・§5.3
import "server-only";

import { and, asc, eq, inArray, or, sql } from "drizzle-orm";

import { Decimal } from "@/core/decimal";
import type { RoundingMethod } from "@/core/money-rounding";
import { NON_TAXABLE_TAX_CATEGORY_ID } from "@/core/tax-categories";
import type { RevisionPrice } from "@/core/unit-price";
import type { OffsetGuard } from "@/core/offset-excess";
import { readOffsetGuard, readStatusResetWarning } from "@/features/settlements";
import { getDb, type Db } from "@/platform/db/client";
import {
  auxiliaryQuantityTypes,
  consumptionTaxRates,
  inventoryBalances,
  itemCategories,
  items,
  partners,
  priceRevisionLines,
  priceRevisions,
  purchaseDocuments,
  purchaseLines,
  roundingRules,
  salesDocuments,
  salesLineAllocations,
  salesLineAuxiliaries,
  salesLines,
  settlementUnits,
  specs,
  surchargeTypes,
  taxCategories,
  units,
} from "@/platform/db/schema";

import { allocatedElsewhereSql, keyOrNull } from "./allocation-candidates";

type CategoryRow = typeof itemCategories.$inferSelect;
export type SalesFormCategory = Pick<
  CategoryRow,
  | "id"
  | "name"
  | "pricingMode"
  | "splitInventoryBySupplier"
  | "tracksInventory"
  | "allowsSurcharge"
  | "allowsAuxiliaryQuantity"
  | "defaultTaxCategoryId"
>;
type LineRow = typeof salesLines.$inferSelect;
export type SalesFormLine = Pick<
  LineRow,
  | "id"
  | "lineNo"
  | "specId"
  | "sourcePartnerId"
  | "unitPriceTaxMode"
  | "taxCategoryId"
  | "surchargeTypeId"
  | "surchargeName"
  | "surchargeUnitPrice"
  | "lineAmount"
  | "memo"
  | "internalMemo"
> & {
  categoryId: string;
  /** 十進数の文字列（末尾の 0 は落とす） */
  quantity: string;
  unitPrice: string;
  auxiliaries: { typeId: string; name: string; unitName: string; quantity: string }[];
  /** 紐づけ。並びは画面の並び。allocatedElsewhere はこの販売を除く（画面で今の値を足す） */
  allocations: {
    purchaseLineId: string;
    quantity: string;
    purchaseDocumentId: string;
    kind: "purchase" | "harvest";
    documentNumber: string;
    purchaseDate: string;
    partnerId: string;
    partnerName: string;
    grossQuantity: string | null;
    allocatedElsewhere: string;
    /** 紐づけ先の仕入の明細が確定済み（画面は読むだけにする） */
    fixed: boolean;
  }[];
};
type DocumentRow = typeof salesDocuments.$inferSelect;
export type SalesFormDocument = Pick<
  DocumentRow,
  | "id"
  | "version"
  | "documentNumber"
  | "salesDate"
  | "customerId"
  | "roundingMethod"
  | "shippingStatus"
  | "memo"
  | "internalMemo"
> & {
  voided: boolean;
  settlementUnitNumber: string | null;
  /** 保存・削除の前に要精算の確認を出すか（所属する請求の交付・決済・入出金。設計 §6.5） */
  statusResetWarning: boolean;
  /** 相殺の超過の確認の材料（所属の請求／支払に取り消していない相殺があるときだけ。設計 §5.7） */
  offsetGuard: OffsetGuard | null;
  lines: SalesFormLine[];
};

export type SalesFormData = {
  /** 販売に出す区分（利用停止と調整項目を除く。今の販売の明細の区分は含める） */
  categories: SalesFormCategory[];
  document: SalesFormDocument | null;
  customers: { id: string; name: string; version: number }[];
  suppliers: { id: string; name: string }[];
  specs: {
    id: string;
    categoryId: string;
    itemId: string;
    itemName: string;
    specName: string | null;
    unitName: string;
  }[];
  auxiliaryTypes: { id: string; categoryId: string; name: string; unitName: string }[];
  surchargeTypes: { id: string; categoryId: string; name: string; surchargeUnitPrice: number }[];
  taxCategories: { id: string; name: string; isZeroRate: boolean }[];
  taxRates: { taxCategoryId: string; effectiveFrom: string; ratePercent: string }[];
  prices: RevisionPrice[];
  /** 売掛の端数処理の歴代。新規の金額のプレビューに使う（保存のときサーバーが販売日で引くのと同じ） */
  receivableRoundingRules: { effectiveFrom: string; method: RoundingMethod }[];
  /** 規格×仕入先ごとの在庫の残り（inventory_balances）。仕入先で分けない区分は partnerId が null */
  stock: { specId: string; partnerId: string | null; quantity: string }[];
};

const dec = (s: string) => Decimal.parse(s).toKey();
// 規則「規格を使う区分は裏の規格を出さず、使わない区分は裏の規格だけ」（仕入の visibleSpec と同じ）
const visibleSpec = sql`${specs.isBase} <> ${itemCategories.usesSpecs}`;

// 販売の新規で選べるもの（受注の入力も同じ集合）。規格は items・item_categories との結合が要る
export const selectableSalesCategory = and(
  eq(itemCategories.isSuspended, false),
  eq(itemCategories.allowsSettlementAdjustment, false),
)!;
export const selectableCustomer = and(
  eq(partners.isCustomer, true),
  eq(partners.isSuspended, false),
  eq(partners.isSystemCompany, false),
)!;
export const selectableSalesSpec = and(
  selectableSalesCategory,
  eq(items.isSuspended, false),
  eq(specs.isSuspended, false),
  visibleSpec,
)!;
export const salesSpecOrder = [asc(items.sortOrder), asc(items.name), asc(specs.sortOrder), asc(specs.name)];

/** 利用停止と「調整項目として利用する」の区分を除く（仕入と同じ絞り）。並び順 → 名称 */
export async function listSalesCategories(db: Db = getDb()): Promise<{ id: string; name: string }[]> {
  return db
    .select({ id: itemCategories.id, name: itemCategories.name })
    .from(itemCategories)
    .where(selectableSalesCategory)
    .orderBy(asc(itemCategories.sortOrder), asc(itemCategories.name));
}

/** 伝票の今の値（取り消し済みも）。無ければ null */
async function readDocument(db: Db, id: string): Promise<SalesFormDocument | null> {
  const [row] = await db
    .select({ doc: salesDocuments, settlementUnitNumber: settlementUnits.unitNumber })
    .from(salesDocuments)
    .leftJoin(settlementUnits, eq(settlementUnits.id, salesDocuments.settlementUnitId))
    .where(eq(salesDocuments.id, id));
  if (!row) return null;
  const lines = await db
    .select({ line: salesLines, categoryId: items.categoryId })
    .from(salesLines)
    .innerJoin(specs, eq(specs.id, salesLines.specId))
    .innerJoin(items, eq(items.id, specs.itemId))
    .where(eq(salesLines.documentId, id))
    .orderBy(asc(salesLines.lineNo));
  const lineIds = lines.map((l) => l.line.id);
  const auxiliaries =
    lineIds.length === 0
      ? []
      : await db.select().from(salesLineAuxiliaries).where(inArray(salesLineAuxiliaries.lineId, lineIds));
  const allocations =
    lineIds.length === 0
      ? []
      : await db
          .select({
            salesLineId: salesLineAllocations.salesLineId,
            purchaseLineId: salesLineAllocations.purchaseLineId,
            quantity: salesLineAllocations.quantity,
            purchaseDocumentId: purchaseDocuments.id,
            kind: purchaseDocuments.kind,
            documentNumber: purchaseDocuments.documentNumber,
            purchaseDate: purchaseDocuments.purchaseDate,
            partnerId: purchaseLines.partnerId,
            partnerName: partners.name,
            grossQuantity: purchaseLines.grossQuantity,
            allocatedElsewhere: allocatedElsewhereSql(id),
            fixed: sql<boolean>`${purchaseLines.fixedAt} IS NOT NULL`,
          })
          .from(salesLineAllocations)
          .innerJoin(purchaseLines, eq(purchaseLines.id, salesLineAllocations.purchaseLineId))
          .innerJoin(purchaseDocuments, eq(purchaseDocuments.id, purchaseLines.documentId))
          .innerJoin(partners, eq(partners.id, purchaseLines.partnerId))
          .where(inArray(salesLineAllocations.salesLineId, lineIds))
          .orderBy(asc(salesLineAllocations.sortOrder));
  const d = row.doc;
  return {
    id: d.id,
    version: d.version,
    documentNumber: d.documentNumber,
    salesDate: d.salesDate,
    customerId: d.customerId,
    roundingMethod: d.roundingMethod,
    shippingStatus: d.shippingStatus,
    memo: d.memo,
    internalMemo: d.internalMemo,
    voided: d.voidedAt !== null,
    settlementUnitNumber: row.settlementUnitNumber,
    statusResetWarning: await readStatusResetWarning(db, d.settlementUnitId),
    offsetGuard: await readOffsetGuard(db, d.settlementUnitId),
    lines: lines.map(({ line: l, categoryId }) => ({
      id: l.id,
      lineNo: l.lineNo,
      categoryId,
      specId: l.specId,
      sourcePartnerId: l.sourcePartnerId,
      quantity: dec(l.quantity),
      unitPrice: dec(l.unitPrice),
      unitPriceTaxMode: l.unitPriceTaxMode,
      taxCategoryId: l.taxCategoryId,
      surchargeTypeId: l.surchargeTypeId,
      surchargeName: l.surchargeName,
      surchargeUnitPrice: l.surchargeUnitPrice,
      lineAmount: l.lineAmount,
      memo: l.memo,
      internalMemo: l.internalMemo,
      auxiliaries: auxiliaries
        .filter((a) => a.lineId === l.id)
        .map((a) => ({
          typeId: a.auxiliaryQuantityTypeId,
          name: a.name,
          unitName: a.unitName,
          quantity: dec(a.quantity),
        })),
      allocations: allocations
        .filter((a) => a.salesLineId === l.id)
        .map(({ salesLineId: _, ...a }) => ({
          ...a,
          quantity: dec(a.quantity),
          grossQuantity: keyOrNull(a.grossQuantity),
          allocatedElsewhere: dec(a.allocatedElsewhere),
        })),
    })),
  };
}

/** 詳細の画面の値。id が null なら新規、無ければ null。選べるものは利用停止を除き、今の販売にあるものは含める */
export async function getSalesForm(id: string | null, db: Db = getDb()): Promise<SalesFormData | null> {
  const document = id === null ? null : await readDocument(db, id);
  if (id !== null && !document) return null;
  const lines = document?.lines ?? [];
  const lineSpecIds = lines.map((l) => l.specId);
  const lineCategoryIds = [...new Set(lines.map((l) => l.categoryId))];
  const inLineCategories = (col: Parameters<typeof inArray>[0]) =>
    lineCategoryIds.length === 0 ? undefined : inArray(col, lineCategoryIds);

  const categories = await db
    .select({
      id: itemCategories.id,
      name: itemCategories.name,
      pricingMode: itemCategories.pricingMode,
      splitInventoryBySupplier: itemCategories.splitInventoryBySupplier,
      tracksInventory: itemCategories.tracksInventory,
      allowsSurcharge: itemCategories.allowsSurcharge,
      allowsAuxiliaryQuantity: itemCategories.allowsAuxiliaryQuantity,
      defaultTaxCategoryId: itemCategories.defaultTaxCategoryId,
    })
    .from(itemCategories)
    .where(or(selectableSalesCategory, inLineCategories(itemCategories.id)))
    .orderBy(asc(itemCategories.sortOrder), asc(itemCategories.name));
  const categoryIds = categories.map((c) => c.id);

  const customers = await db
    .select({ id: partners.id, name: partners.name, version: partners.version })
    .from(partners)
    .where(or(selectableCustomer, document ? eq(partners.id, document.customerId) : undefined))
    .orderBy(asc(partners.name));
  const sourceIds = lines.flatMap((l) => (l.sourcePartnerId ? [l.sourcePartnerId] : []));
  const suppliers = await db
    .select({ id: partners.id, name: partners.name })
    .from(partners)
    .where(
      or(
        and(eq(partners.isSupplier, true), eq(partners.isSuspended, false), eq(partners.isSystemCompany, false)),
        sourceIds.length === 0 ? undefined : inArray(partners.id, sourceIds),
      ),
    )
    .orderBy(asc(partners.name));

  const specRows = await db
    .select({
      id: specs.id,
      categoryId: items.categoryId,
      itemId: items.id,
      itemName: items.name,
      specName: specs.name,
      isBase: specs.isBase,
      unitName: units.name,
    })
    .from(specs)
    .innerJoin(items, eq(items.id, specs.itemId))
    .innerJoin(units, eq(units.id, items.unitId))
    .innerJoin(itemCategories, eq(itemCategories.id, items.categoryId))
    .where(or(selectableSalesSpec, lineSpecIds.length === 0 ? undefined : inArray(specs.id, lineSpecIds)))
    .orderBy(...salesSpecOrder);
  const specIds = specRows.map((s) => s.id);

  const lineTypeIds = lines.flatMap((l) => l.auxiliaries.map((a) => a.typeId));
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
        and(inArray(auxiliaryQuantityTypes.itemCategoryId, categoryIds), eq(auxiliaryQuantityTypes.isSuspended, false)),
        lineTypeIds.length === 0 ? undefined : inArray(auxiliaryQuantityTypes.id, lineTypeIds),
      ),
    )
    .orderBy(asc(auxiliaryQuantityTypes.sortOrder), asc(auxiliaryQuantityTypes.name));

  const lineSurchargeIds = lines.flatMap((l) => (l.surchargeTypeId ? [l.surchargeTypeId] : []));
  const surchargeRows = await db
    .select({
      id: surchargeTypes.id,
      categoryId: surchargeTypes.itemCategoryId,
      name: surchargeTypes.name,
      surchargeUnitPrice: surchargeTypes.surchargeUnitPrice,
    })
    .from(surchargeTypes)
    .where(
      or(
        and(inArray(surchargeTypes.itemCategoryId, categoryIds), eq(surchargeTypes.isSuspended, false)),
        lineSurchargeIds.length === 0 ? undefined : inArray(surchargeTypes.id, lineSurchargeIds),
      ),
    )
    .orderBy(asc(surchargeTypes.sortOrder), asc(surchargeTypes.name));

  const usedTaxIds = [
    NON_TAXABLE_TAX_CATEGORY_ID,
    ...categories.map((c) => c.defaultTaxCategoryId),
    ...lines.map((l) => l.taxCategoryId),
  ];
  const taxCategoryRows = await db
    .select({ id: taxCategories.id, name: taxCategories.name, isZeroRate: taxCategories.isZeroRate })
    .from(taxCategories)
    .where(or(eq(taxCategories.isSuspended, false), inArray(taxCategories.id, usedTaxIds)))
    .orderBy(asc(taxCategories.sortOrder), asc(taxCategories.name));
  const taxRates = await db
    .select({
      taxCategoryId: consumptionTaxRates.taxCategoryId,
      effectiveFrom: consumptionTaxRates.effectiveFrom,
      ratePercent: consumptionTaxRates.ratePercent,
    })
    .from(consumptionTaxRates)
    .orderBy(asc(consumptionTaxRates.effectiveFrom));

  const prices =
    specIds.length === 0
      ? []
      : await db
          .select({
            effectiveFrom: priceRevisions.effectiveFrom,
            specId: priceRevisionLines.specId,
            purchaseUnitPrice: priceRevisionLines.purchaseUnitPrice,
            salesUnitPrice: priceRevisionLines.salesUnitPrice,
          })
          .from(priceRevisionLines)
          .innerJoin(priceRevisions, eq(priceRevisions.id, priceRevisionLines.revisionId))
          .where(inArray(priceRevisionLines.specId, specIds));

  const receivableRoundingRules = await db
    .select({ effectiveFrom: roundingRules.effectiveFrom, method: roundingRules.method })
    .from(roundingRules)
    .where(eq(roundingRules.target, "receivable"));

  const stock =
    specIds.length === 0
      ? []
      : await db
          .select({
            specId: inventoryBalances.specId,
            partnerId: inventoryBalances.partnerId,
            quantity: inventoryBalances.quantity,
          })
          .from(inventoryBalances)
          .where(inArray(inventoryBalances.specId, specIds));

  return {
    categories,
    document,
    customers,
    suppliers,
    specs: specRows.map(({ isBase, ...s }) => ({ ...s, specName: isBase ? null : s.specName })),
    auxiliaryTypes,
    surchargeTypes: surchargeRows,
    taxCategories: taxCategoryRows,
    taxRates,
    prices,
    receivableRoundingRules,
    stock: stock.map((s) => ({ ...s, quantity: dec(s.quantity) })),
  };
}
