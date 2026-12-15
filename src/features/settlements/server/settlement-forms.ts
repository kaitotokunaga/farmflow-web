// 責務: 請求／支払の詳細の読み取り（画面の値・対象取引の候補・要精算の確認）と入金／出金の内容。設計 §6.3・§4.9
import "server-only";

import { and, asc, eq, exists, inArray, isNull, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

import { itemSpecLabel } from "@/core/list-query";
import type { DateOnly } from "@/core/primitives";
import type { RevisionPrice } from "@/core/unit-price";
import { getDb, type Db } from "@/platform/db/client";
import {
  cashAllocations,
  cashEntries,
  cashRefundAllocations,
  itemCategories,
  items,
  partners,
  priceRevisionLines,
  priceRevisions,
  purchaseDocuments,
  purchaseLines,
  salesDocuments,
  settlementUnits,
  specs,
  taxCategories,
  units,
} from "@/platform/db/schema";

import type { UnitAllocation } from "../rules/cash";
import type { DeliveryStatus } from "../rules/delivery-status";
import {
  needsStatusResetWarning,
  type CashProgress,
  type RoundingRuleRow,
  type Side,
  type TaxCategoryRates,
} from "../rules/settlement-close";
import type { AdjustmentLine } from "../rules/settlement-input";
import type { SourceDocument } from "../rules/version-content";
import type { PrintLayout } from "../rules/version-snapshot";

import {
  memberOf,
  parseLayout,
  readAdjustments,
  readCashActivity,
  readRoundingRules,
  readSourceDocuments,
  readTaxCategories,
} from "./close-settlement-unit";
import { readRelatedRefunds } from "./cash-entry-scope";
import { hasUnconfirmedLine, readPartnerBalance, readUnitAllocations, sortableTime } from "./cash-state";
import { listSettlementPartners } from "./settlement-list";

type UnitRow = typeof settlementUnits.$inferSelect;
type CashEntryRow = { id: string; entryDate: DateOnly; amount: number; memo: string | null; cancelled: boolean };

/** 充当（取消を問わない）から辿った入金すべて（取り消した入金も）。WinUI FindCashEntries */
function readUnitCashEntries(db: Db, unitId: string): Promise<CashEntryRow[]> {
  return db
    .select({
      id: cashEntries.id,
      entryDate: cashEntries.entryDate,
      amount: cashEntries.amount,
      memo: cashEntries.memo,
      cancelled: cashEntries.cancelled,
    })
    .from(cashEntries)
    .where(
      exists(
        db
          .select({ one: sql`1` })
          .from(cashAllocations)
          .where(and(eq(cashAllocations.cashEntryId, cashEntries.id), eq(cashAllocations.settlementUnitId, unitId))),
      ),
    )
    .orderBy(asc(cashEntries.entryDate), asc(sortableTime(cashEntries.createdAt)), asc(cashEntries.id));
}

export type SettlementFormData = {
  side: Side;
  unit:
    | null
    | (Pick<
        UnitRow,
        | "id"
        | "version"
        | "unitNumber"
        | "partnerId"
        | "name"
        | "issueDate"
        | "transferDueDate"
        | "sealChoice"
        | "memo"
        | "internalMemo"
        | "needsSettlement"
        | "hasBeenFullySettled"
        | "allocatedTotal"
      > & {
        deliveryStatus: DeliveryStatus;
        /** 詳細のバッジは detailCashLabel(cashProgress) */
        cashProgress: CashProgress;
        statusResetWarning: boolean;
        printLayout: PrintLayout;
        /** id は保存済みの行の id（保存の入力に返すと、変えていない行は保存済みの金額のまま） */
        adjustments: (AdjustmentLine & { id: string })[];
        /** 締めた金額の列（入出金の状態はこの額で出す） */
        targetAmount: number;
        difference: number;
        /** 取引先の未充当（請求なら未充当入金、支払なら未充当出金） */
        partnerBalance: number;
        /** 取り消していない充当（サマリの入金額・残額） */
        allocations: UnitAllocation[];
        /** 充当（取消を問わない）から辿った入金すべて。入金日 → 作成時刻 → id（設計 §4.9） */
        cashEntries: CashEntryRow[];
        /** 保存済みの所属に清算重量が未確定の仕入があるか（入出金を止める判定。WinUI IsPayableWeightUnconfirmed） */
        amountUnconfirmed: boolean;
      });
  partners: { id: string; name: string }[];
  documents: SourceDocument[];
  /** categoryDefaultTaxCategoryId は区分を選んだときの税率の既定（WinUI Detail.xaml.cs:1735-1736） */
  adjustmentItems: {
    specId: string;
    categoryName: string;
    categoryDefaultTaxCategoryId: string;
    label: string;
    unitName: string;
  }[];
  /** 調整の品目の単価の改定（品目を選んだときの単価の既定。WinUI ApplyLineDefaultsFromSpec） */
  prices: RevisionPrice[];
  taxCategories: TaxCategoryRates[];
  taxOptions: { id: string; name: string }[];
  roundingRules: RoundingRuleRow[];
};

/** 要精算の確認が要るか（交付済か再交付必要の請求・決済済み・入出金か相殺がある）。null（新規）は false */
export async function readStatusResetWarning(db: Db, unitId: string | null): Promise<boolean> {
  if (unitId === null) return false;
  const [u] = await db
    .select({
      side: settlementUnits.side,
      deliveryStatus: settlementUnits.deliveryStatus,
      cashProgress: settlementUnits.cashProgress,
    })
    .from(settlementUnits)
    .where(eq(settlementUnits.id, unitId));
  if (!u) return false;
  const a = await readCashActivity(db, unitId);
  return needsStatusResetWarning({ ...u, hasCashOrOffset: a.liveCashEntries || a.offsets });
}

/** 詳細の値。side が違う・取り消した請求／支払は null。id が null なら新規（unit null） */
export async function getSettlementForm(
  side: Side,
  id: string | null,
  db: Db = getDb(),
): Promise<SettlementFormData | null> {
  let unit: UnitRow | undefined;
  if (id !== null) {
    [unit] = await db.select().from(settlementUnits).where(eq(settlementUnits.id, id));
    if (!unit || unit.side !== side || unit.voidedAt !== null) return null;
  }
  const adjustments = unit ? await readAdjustments(db, unit.id) : [];
  const storedSpecIds = adjustments.flatMap((a) => (a.specId === null ? [] : [a.specId]));
  const storedTaxIds = adjustments.map((a) => a.taxCategoryId);

  const partnerRows = await listSettlementPartners(side, db);
  // 今の取引先が候補に無い（役割を外した）ときも先頭に出す。無いと選択の欄が空に見え、保存で別の取引先に変わる
  const currentPartnerId = unit?.partnerId;
  if (currentPartnerId !== undefined && !partnerRows.some((p) => p.id === currentPartnerId)) {
    partnerRows.unshift(
      ...(await db
        .select({ id: partners.id, name: partners.name })
        .from(partners)
        .where(eq(partners.id, currentPartnerId))),
    );
  }

  // 調整の品目: 「調整項目として利用する」区分の停止していない品目と画面に出す規格（保存済みの規格は停止していても残す）
  const itemRows = await db
    .select({
      specId: specs.id,
      categoryName: itemCategories.name,
      categoryDefaultTaxCategoryId: itemCategories.defaultTaxCategoryId,
      itemName: items.name,
      specName: sql<string | null>`CASE WHEN ${specs.isBase} THEN NULL ELSE ${specs.name} END`,
      unitName: units.name,
    })
    .from(specs)
    .innerJoin(items, eq(items.id, specs.itemId))
    .innerJoin(itemCategories, eq(itemCategories.id, items.categoryId))
    .innerJoin(units, eq(units.id, items.unitId))
    .where(
      and(
        eq(itemCategories.allowsSettlementAdjustment, true),
        or(
          and(
            eq(itemCategories.isSuspended, false),
            eq(items.isSuspended, false),
            eq(specs.isSuspended, false),
            sql`${specs.isBase} <> ${itemCategories.usesSpecs}`,
          ),
          storedSpecIds.length === 0 ? sql`false` : inArray(specs.id, storedSpecIds),
        ),
      ),
    )
    .orderBy(
      asc(itemCategories.sortOrder),
      asc(itemCategories.name),
      asc(items.sortOrder),
      asc(items.name),
      asc(specs.sortOrder),
      asc(specs.name),
    );

  // 税率の選択肢: 停止していない区分と、この請求／支払の調整行が使う区分（WinUI TaxCategoryUi.ActiveChoices）
  const taxOptions = await db
    .select({ id: taxCategories.id, name: taxCategories.name })
    .from(taxCategories)
    .where(
      or(
        eq(taxCategories.isSuspended, false),
        storedTaxIds.length === 0 ? sql`false` : inArray(taxCategories.id, storedTaxIds),
      ),
    )
    .orderBy(asc(taxCategories.sortOrder), asc(taxCategories.name));

  const specIds = itemRows.map((r) => r.specId);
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

  return {
    side,
    unit: unit
      ? {
          id: unit.id,
          version: unit.version,
          unitNumber: unit.unitNumber,
          partnerId: unit.partnerId,
          name: unit.name,
          issueDate: unit.issueDate,
          transferDueDate: unit.transferDueDate,
          sealChoice: unit.sealChoice,
          memo: unit.memo,
          internalMemo: unit.internalMemo,
          deliveryStatus: unit.deliveryStatus,
          cashProgress: unit.cashProgress,
          needsSettlement: unit.needsSettlement,
          hasBeenFullySettled: unit.hasBeenFullySettled,
          allocatedTotal: unit.allocatedTotal,
          statusResetWarning: await readStatusResetWarning(db, unit.id),
          printLayout: parseLayout(unit.printLayout),
          adjustments,
          targetAmount: unit.targetAmount,
          difference: unit.difference,
          partnerBalance: await readPartnerBalance(db, unit.partnerId, side),
          allocations: await readUnitAllocations(db, unit.id),
          cashEntries: await readUnitCashEntries(db, unit.id),
          amountUnconfirmed: await hasUnconfirmedLine(db, unit.id),
        }
      : null,
    partners: partnerRows,
    documents: unit ? await readSourceDocuments(db, side, memberOf(side, unit.id)) : [],
    adjustmentItems: itemRows.map((r) => ({
      specId: r.specId,
      categoryName: r.categoryName,
      categoryDefaultTaxCategoryId: r.categoryDefaultTaxCategoryId,
      label: itemSpecLabel(r.itemName, r.specName),
      unitName: r.unitName,
    })),
    prices,
    taxCategories: await readTaxCategories(db),
    taxOptions,
    roundingRules: await readRoundingRules(db, side),
  };
}

/**
 * 対象取引の候補: 取り消していない伝票で、未所属か unitId のもの。請求は得意先が一致する販売、
 * 支払は種別が仕入で、伝票の仕入先か明細のどれかの仕入先が一致するもの。日付の降順 → 番号の降順
 */
export async function listSettlementCandidates(
  input: { side: Side; partnerId: string; unitId: string | null },
  db: Db = getDb(),
): Promise<SourceDocument[]> {
  const { side, partnerId, unitId } = input;
  if (side === "receivable") {
    return readSourceDocuments(
      db,
      side,
      and(
        isNull(salesDocuments.voidedAt),
        eq(salesDocuments.customerId, partnerId),
        unitId === null
          ? isNull(salesDocuments.settlementUnitId)
          : or(isNull(salesDocuments.settlementUnitId), eq(salesDocuments.settlementUnitId, unitId)),
      ),
    );
  }
  return readSourceDocuments(
    db,
    side,
    and(
      isNull(purchaseDocuments.voidedAt),
      unitId === null
        ? isNull(purchaseDocuments.settlementUnitId)
        : or(isNull(purchaseDocuments.settlementUnitId), eq(purchaseDocuments.settlementUnitId, unitId)),
      or(
        eq(purchaseDocuments.partnerId, partnerId),
        exists(
          db
            .select({ one: sql`1` })
            .from(purchaseLines)
            .where(and(eq(purchaseLines.documentId, purchaseDocuments.id), eq(purchaseLines.partnerId, partnerId))),
        ),
      ),
    ),
  );
}

export type CashEntryDetail = {
  id: string;
  side: Side;
  partnerId: string;
  amount: number;
  entryDate: DateOnly;
  memo: string | null;
  cancelled: boolean;
  /** 取り消していない充当（充当日 → 作成時刻 → id） */
  claims: { unitId: string; unitNumber: string; amount: number; allocationDate: DateOnly }[];
  /** この入金を原資とする取り消していない返金充当（作成時刻 → id）。日付は返金の入金日 */
  refunds: { amount: number; refundDate: DateOnly }[];
  /** 関連の返金（修正・取消の問いに使う） */
  related: { id: string; amount: number }[];
};

/** 入金／出金の内容（内訳と修正のダイアログの値。取り消した行も読む）。無ければ null。別の取引先かは呼び手が partnerId で見る */
export async function getCashEntryDetail(entryId: string, db: Db = getDb()): Promise<CashEntryDetail | null> {
  const [entry] = await db
    .select({
      id: cashEntries.id,
      side: cashEntries.side,
      partnerId: cashEntries.partnerId,
      amount: cashEntries.amount,
      entryDate: cashEntries.entryDate,
      memo: cashEntries.memo,
      cancelled: cashEntries.cancelled,
    })
    .from(cashEntries)
    .where(eq(cashEntries.id, entryId));
  if (!entry) return null;
  const refundEntries = alias(cashEntries, "refund_entries");
  const [claims, refunds, related] = await Promise.all([
    db
      .select({
        unitId: settlementUnits.id,
        unitNumber: settlementUnits.unitNumber,
        amount: cashAllocations.amount,
        allocationDate: cashAllocations.allocationDate,
      })
      .from(cashAllocations)
      .innerJoin(settlementUnits, eq(settlementUnits.id, cashAllocations.settlementUnitId))
      .where(and(eq(cashAllocations.cashEntryId, entryId), eq(cashAllocations.cancelled, false)))
      .orderBy(
        asc(cashAllocations.allocationDate),
        asc(sortableTime(cashAllocations.createdAt)),
        asc(cashAllocations.id),
      ),
    db
      .select({ amount: cashRefundAllocations.amount, refundDate: refundEntries.entryDate })
      .from(cashRefundAllocations)
      .innerJoin(refundEntries, eq(refundEntries.id, cashRefundAllocations.refundEntryId))
      // 返金の入金そのものが取り消されていれば出さない（WinUI SBS:1491）
      .where(
        and(
          eq(cashRefundAllocations.sourceEntryId, entryId),
          eq(cashRefundAllocations.cancelled, false),
          eq(refundEntries.cancelled, false),
        ),
      )
      .orderBy(asc(sortableTime(cashRefundAllocations.createdAt)), asc(cashRefundAllocations.id)),
    readRelatedRefunds(db, entryId),
  ]);
  return { ...entry, claims, refunds, related: related.map(({ id, amount }) => ({ id, amount })) };
}
