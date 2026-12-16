// 責務: 仕入の読み出し（入口の区分・詳細の画面の値）。設計 §4.1–§4.3
import "server-only";

import { and, asc, eq, inArray, or } from "drizzle-orm";

import { Decimal } from "@/core/decimal";
import { NON_TAXABLE_TAX_CATEGORY_ID } from "@/core/tax-categories";
import type { RoundingMethod } from "@/core/money-rounding";
import type { RevisionPrice } from "@/core/unit-price";
import type { OffsetGuard } from "@/core/offset-excess";
import { readOffsetGuard, readStatusResetWarning } from "@/features/settlements";
import { getDb, type Db } from "@/platform/db/client";
import {
  auxiliaryQuantityTypes,
  consumptionTaxRates,
  itemCategories,
  items,
  partners,
  priceRevisionLines,
  priceRevisions,
  purchaseDocuments,
  purchaseLineAuxiliaries,
  purchaseLines,
  roundingRules,
  settlementUnits,
  specs,
  taxCategories,
  units,
} from "@/platform/db/schema";

import { decOrNull } from "./decimal";
import { readLinkedSales, type LinkedSale } from "./line-allocations";
import { visibleSpec } from "./visible-spec";

type CategoryRow = typeof itemCategories.$inferSelect;
export type PurchaseFormCategory = Pick<
  CategoryRow,
  "id" | "name" | "pricingMode" | "allowsAuxiliaryQuantity" | "defaultTaxCategoryId"
>;
type LineRow = typeof purchaseLines.$inferSelect;
export type PurchaseFormLine = Pick<
  LineRow,
  "id" | "lineNo" | "specId" | "unitPriceTaxMode" | "taxCategoryId" | "lineAmount" | "memo" | "internalMemo"
> & {
  categoryId: string;
  /** 十進数の文字列（末尾の 0 は落とす） */
  grossQuantity: string | null;
  quantity: string | null;
  unitPrice: string;
  auxiliaries: { typeId: string; name: string; unitName: string; quantity: string }[];
  /** 紐づいている販売（取り消していないもの）。仕入の側では外せないので、リンクで販売へ行く */
  linkedSales: LinkedSale[];
  /** 確定済み（総重量・清算重量・規格・仕入先は読むだけ） */
  fixed: boolean;
};
type DocumentRow = typeof purchaseDocuments.$inferSelect;
export type PurchaseFormDocument = Pick<
  DocumentRow,
  | "id"
  | "version"
  | "documentNumber"
  | "purchaseDate"
  | "deliveryDate"
  | "partnerId"
  | "memo"
  | "internalMemo"
  | "roundingMethod"
> & {
  voided: boolean;
  settlementUnitNumber: string | null;
  /** 保存・削除の前に要精算の確認を出すか（所属する支払の交付・決済・入出金。設計 §6.5） */
  statusResetWarning: boolean;
  /** 相殺の超過の確認の材料（所属の請求／支払に取り消していない相殺があるときだけ。設計 §5.7） */
  offsetGuard: OffsetGuard | null;
  lines: PurchaseFormLine[];
};

export type PurchaseFormData = {
  /** 一覧の区分（新しい明細の区分） */
  category: PurchaseFormCategory;
  /** 旧から移した混在の仕入で、一覧の区分でない明細の区分 */
  otherCategories: PurchaseFormCategory[];
  document: PurchaseFormDocument | null;
  partners: { id: string; name: string; hasInvoiceRegistration: boolean; version: number }[];
  specs: {
    id: string;
    categoryId: string;
    itemId: string;
    itemName: string;
    specName: string | null;
    unitName: string;
  }[];
  auxiliaryTypes: { id: string; categoryId: string; name: string; unitName: string }[];
  taxCategories: { id: string; name: string; isZeroRate: boolean }[];
  taxRates: { taxCategoryId: string; effectiveFrom: string; ratePercent: string }[];
  prices: RevisionPrice[];
  /** 支払の端数処理の歴代。新規の金額のプレビューに使う（保存のときサーバーが仕入日で引くのと同じ） */
  payableRoundingRules: { effectiveFrom: string; method: RoundingMethod }[];
};

const dec = (s: string) => Decimal.parse(s).toKey();
const keyOrNull = (s: string | null) => decOrNull(s)?.toKey() ?? null;

/** 利用停止と「調整項目として利用する」の区分を除く。並び順 → 名称 */
export async function listPurchaseCategories(db: Db = getDb()): Promise<{ id: string; name: string }[]> {
  return db
    .select({ id: itemCategories.id, name: itemCategories.name })
    .from(itemCategories)
    .where(and(eq(itemCategories.isSuspended, false), eq(itemCategories.allowsSettlementAdjustment, false)))
    .orderBy(asc(itemCategories.sortOrder), asc(itemCategories.name));
}

/** 伝票の今の値。種別が違えば null */
export async function readDocument(
  db: Db,
  id: string,
  kind: "purchase" | "harvest" = "purchase",
): Promise<PurchaseFormDocument | null> {
  const [doc] = await db
    .select({ doc: purchaseDocuments, settlementUnitNumber: settlementUnits.unitNumber })
    .from(purchaseDocuments)
    .leftJoin(settlementUnits, eq(settlementUnits.id, purchaseDocuments.settlementUnitId))
    .where(eq(purchaseDocuments.id, id));
  if (!doc || doc.doc.kind !== kind) return null;
  const lines = await db
    .select({ line: purchaseLines, categoryId: items.categoryId })
    .from(purchaseLines)
    .innerJoin(specs, eq(specs.id, purchaseLines.specId))
    .innerJoin(items, eq(items.id, specs.itemId))
    .where(eq(purchaseLines.documentId, id))
    .orderBy(asc(purchaseLines.lineNo));
  const auxiliaries =
    lines.length === 0
      ? []
      : await db
          .select()
          .from(purchaseLineAuxiliaries)
          .where(
            inArray(
              purchaseLineAuxiliaries.lineId,
              lines.map((l) => l.line.id),
            ),
          );
  const linked = await readLinkedSales(
    db,
    lines.map((l) => l.line.id),
  );
  const d = doc.doc;
  return {
    id: d.id,
    version: d.version,
    documentNumber: d.documentNumber,
    purchaseDate: d.purchaseDate,
    deliveryDate: d.deliveryDate,
    partnerId: d.partnerId,
    memo: d.memo,
    internalMemo: d.internalMemo,
    roundingMethod: d.roundingMethod,
    voided: d.voidedAt !== null,
    settlementUnitNumber: doc.settlementUnitNumber,
    statusResetWarning: await readStatusResetWarning(db, d.settlementUnitId),
    offsetGuard: await readOffsetGuard(db, d.settlementUnitId),
    lines: lines.map(({ line: l, categoryId }) => ({
      id: l.id,
      lineNo: l.lineNo,
      categoryId,
      specId: l.specId,
      grossQuantity: keyOrNull(l.grossQuantity),
      quantity: keyOrNull(l.quantity),
      unitPrice: dec(l.unitPrice),
      unitPriceTaxMode: l.unitPriceTaxMode,
      taxCategoryId: l.taxCategoryId,
      lineAmount: l.lineAmount,
      memo: l.memo,
      internalMemo: l.internalMemo,
      linkedSales: linked.get(l.id) ?? [],
      fixed: l.fixedAt !== null,
      auxiliaries: auxiliaries
        .filter((a) => a.lineId === l.id)
        .map((a) => ({
          typeId: a.auxiliaryQuantityTypeId,
          name: a.name,
          unitName: a.unitName,
          quantity: dec(a.quantity),
        })),
    })),
  };
}

/** 詳細の画面の値。id が null なら新規。区分が無い・既存で明細のどれもその区分でなければ null。選べるものは利用停止を除き、今の仕入にあるものは含める */
export async function getPurchaseForm(
  categoryId: string,
  id: string | null,
  db: Db = getDb(),
): Promise<PurchaseFormData | null> {
  const document = id === null ? null : await readDocument(db, id);
  if (id !== null && (!document || !document.lines.some((l) => l.categoryId === categoryId))) return null;
  const lines = document?.lines ?? [];
  const lineSpecIds = lines.map((l) => l.specId);
  const categoryIds = [...new Set([categoryId, ...lines.map((l) => l.categoryId)])];

  const categories = await db
    .select({
      id: itemCategories.id,
      name: itemCategories.name,
      pricingMode: itemCategories.pricingMode,
      allowsAuxiliaryQuantity: itemCategories.allowsAuxiliaryQuantity,
      defaultTaxCategoryId: itemCategories.defaultTaxCategoryId,
    })
    .from(itemCategories)
    .where(inArray(itemCategories.id, categoryIds));
  const category = categories.find((c) => c.id === categoryId);
  if (!category) return null;

  const partnerRows = await db
    .select({
      id: partners.id,
      name: partners.name,
      hasInvoiceRegistration: partners.hasInvoiceRegistration,
      version: partners.version,
    })
    .from(partners)
    .where(
      or(
        and(eq(partners.isSupplier, true), eq(partners.isSuspended, false), eq(partners.isSystemCompany, false)),
        document?.partnerId ? eq(partners.id, document.partnerId) : undefined,
      ),
    )
    .orderBy(asc(partners.name));

  // 規格を使う区分は裏の規格を出さず、使わない区分は裏の規格だけ（単価表と同じ）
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
    .where(
      or(
        and(
          eq(itemCategories.id, categoryId),
          eq(itemCategories.isSuspended, false),
          eq(items.isSuspended, false),
          eq(specs.isSuspended, false),
          visibleSpec,
        ),
        lineSpecIds.length === 0 ? undefined : inArray(specs.id, lineSpecIds),
      ),
    )
    .orderBy(asc(items.sortOrder), asc(items.name), asc(specs.sortOrder), asc(specs.name));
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

  const payableRoundingRules = await db
    .select({ effectiveFrom: roundingRules.effectiveFrom, method: roundingRules.method })
    .from(roundingRules)
    .where(eq(roundingRules.target, "payable"));

  return {
    category,
    otherCategories: categories.filter((c) => c.id !== categoryId),
    document,
    partners: partnerRows,
    specs: specRows.map(({ isBase, ...s }) => ({ ...s, specName: isBase ? null : s.specName })),
    auxiliaryTypes,
    taxCategories: taxCategoryRows,
    taxRates,
    prices,
    payableRoundingRules,
  };
}
