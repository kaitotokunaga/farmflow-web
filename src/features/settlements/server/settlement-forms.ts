// 責務: 請求／支払の詳細の読み取り（画面の値・対象取引の候補・要精算の確認・相殺のカードと選択のダイアログの値・繰越のカードと取込の候補）と入金／出金の内容。設計 §6.1・§6.3・§4.9
import "server-only";

import { and, asc, desc, eq, exists, inArray, isNull, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

import { itemSpecLabel } from "@/core/list-query";
import type { DateOnly } from "@/core/primitives";
import type { OffsetGuard } from "@/core/offset-excess";
import type { RevisionPrice } from "@/core/unit-price";
import { getDb, type Db } from "@/platform/db/client";
import {
  cashAllocations,
  cashEntries,
  cashRefundAllocations,
  itemCategories,
  items,
  offsetAmounts,
  offsets,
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
import { offsetRoom } from "../rules/offsets";
import {
  needsStatusResetWarning,
  type CashProgress,
  type RoundingRuleRow,
  type Side,
  type TaxCategoryRates,
} from "../rules/settlement-close";
import type { AdjustmentLine } from "../rules/settlement-input";
import { pickerDocumentText } from "../rules/settlement-text";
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
import {
  readCarryoverCandidates,
  readCarryoverRows,
  type CarryoverCandidate,
  type CarryoverCardRow,
} from "./carryovers";
import { readRelatedRefunds } from "./cash-entry-scope";
import {
  hasUnconfirmedLine,
  readPartnerBalance,
  readUnitAllocations,
  sortableTime,
  unconfirmedUnitIds,
} from "./cash-state";
import { offsetCapacities, readLiveCarryovers, readLiveOffsets } from "./rebalance";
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

/** 取り消していない相殺 1 本（カードの行）。counterpartTargetBefore は相手の清算額 */
export type OffsetCardRow = {
  id: string;
  counterpartId: string;
  counterpartNumber: string;
  counterpartName: string;
  counterpartTargetBefore: number;
  amount: number;
  memo: string | null;
  date: DateOnly;
};

/** 相殺の選択の相手。room は自分に触れる相殺を除いた相手の余地。documents は対象取引の見出し（pickerDocumentText） */
export type OffsetCandidate = {
  unitId: string;
  unitNumber: string;
  name: string;
  room: number;
  linked: boolean;
  /** 清算重量未確定の支払（選べない。サーバーも衝突で止める） */
  amountUnconfirmed: boolean;
  documents: string[];
  clearingAmount: number;
  offsetAmount: number;
  targetAmount: number;
};

/**
 * 相殺のカードの行（日付 → id）と選択のダイアログの値（設計 §6.1・§6.2）。候補は同じ取引先・反対の side・削除していない・自分以外で、
 * 余地 > 0 か結んでいるもの（仮決定 23）。番号の降順。自分の残枠は相殺上限（自分の相殺は全部自分に触れる）
 */
async function readOffsetView(db: Db, unit: UnitRow) {
  const otherSide: Side = unit.side === "receivable" ? "payable" : "receivable";
  const others = await db
    .select({
      id: settlementUnits.id,
      unitNumber: settlementUnits.unitNumber,
      name: settlementUnits.name,
      clearingAmount: settlementUnits.clearingAmount,
      offsetAmount: settlementUnits.offsetAmount,
      targetAmount: settlementUnits.targetAmount,
    })
    .from(settlementUnits)
    .where(
      and(
        eq(settlementUnits.partnerId, unit.partnerId),
        eq(settlementUnits.side, otherSide),
        isNull(settlementUnits.voidedAt),
      ),
    )
    .orderBy(desc(settlementUnits.unitNumber));
  const ids = [unit.id, ...others.map((o) => o.id)];
  const [live, carry] = await Promise.all([readLiveOffsets(db, ids), readLiveCarryovers(db, ids)]);
  const capacity = await offsetCapacities(db, [unit, ...others], carry);
  const counterpartOf = (o: (typeof live)[number], unitId: string) =>
    o.receivableUnitId === unitId ? o.payableUnitId : o.receivableUnitId;
  const touching = (unitId: string) => live.filter((o) => o.receivableUnitId === unitId || o.payableUnitId === unitId);

  const own = touching(unit.id);
  const linked = new Set(own.map((o) => counterpartOf(o, unit.id)));
  // 相手は候補（同じ取引先）から探さず直接読む。切替で入った旧データで取引先が違っても行を出す
  const counterpartIds = [...linked];
  const counterparts =
    counterpartIds.length === 0
      ? []
      : await db
          .select({
            id: settlementUnits.id,
            unitNumber: settlementUnits.unitNumber,
            name: settlementUnits.name,
            clearingAmount: settlementUnits.clearingAmount,
          })
          .from(settlementUnits)
          .where(inArray(settlementUnits.id, counterpartIds));
  const rows: OffsetCardRow[] = own.flatMap((o) => {
    const c = counterparts.find((u) => u.id === counterpartOf(o, unit.id));
    // 外部キーがあるので無いことは無い（型のため）
    if (!c) return [];
    return [
      {
        id: o.offsetId,
        counterpartId: c.id,
        counterpartNumber: c.unitNumber,
        counterpartName: c.name,
        counterpartTargetBefore: c.clearingAmount,
        amount: o.amount,
        memo: o.memo,
        date: o.offsetDate,
      },
    ];
  });

  const picked = others
    .map((u) => ({
      u,
      room: offsetRoom({
        capacity: capacity.get(u.id)!,
        offsets: touching(u.id).map((o) => ({ counterpartId: counterpartOf(o, u.id), amount: o.amount })),
        excludeCounterpartId: unit.id,
      }),
    }))
    .filter((x) => x.room > 0 || linked.has(x.u.id));
  const pickedIds = picked.map((x) => x.u.id);
  const memberColumn =
    otherSide === "receivable" ? salesDocuments.settlementUnitId : purchaseDocuments.settlementUnitId;
  const [docs, unconfirmed] = await Promise.all([
    pickedIds.length === 0 ? [] : readSourceDocuments(db, otherSide, inArray(memberColumn, pickedIds)),
    otherSide === "payable" ? unconfirmedUnitIds(db, pickedIds) : new Set<string>(),
  ]);
  // SourceDocument は所属を持たないので、伝票 → 相手を引き直す
  const docIds = docs.map((d) => d.id);
  const docUnits =
    docIds.length === 0
      ? []
      : otherSide === "receivable"
        ? await db
            .select({ id: salesDocuments.id, unitId: salesDocuments.settlementUnitId })
            .from(salesDocuments)
            .where(inArray(salesDocuments.id, docIds))
        : await db
            .select({ id: purchaseDocuments.id, unitId: purchaseDocuments.settlementUnitId })
            .from(purchaseDocuments)
            .where(inArray(purchaseDocuments.id, docIds));
  const docUnit = new Map(docUnits.map((d) => [d.id, d.unitId]));
  const candidates: OffsetCandidate[] = picked.map(({ u, room }) => ({
    unitId: u.id,
    unitNumber: u.unitNumber,
    name: u.name,
    room,
    linked: linked.has(u.id),
    amountUnconfirmed: unconfirmed.has(u.id),
    documents: docs.filter((d) => docUnit.get(d.id) === u.id).map(pickerDocumentText),
    clearingAmount: u.clearingAmount,
    offsetAmount: u.offsetAmount,
    targetAmount: u.targetAmount,
  }));
  return {
    offsets: rows,
    offsetDialog: { clearingAmount: unit.clearingAmount, ownRoom: capacity.get(unit.id)!, candidates },
  };
}

/** extra: 基本の一覧に無く、保存済みのグループの今の値だから足したもの（画面はその値を持つ行にだけ出す） */
type Choice = { id: string; name: string; extra: boolean };
export type PrintLayoutOptions = { items: Choice[]; suppliers: Choice[] };

/**
 * 印刷内容調整の選択肢（印刷 B 設計 §3.4。WinUI SettlementPrintMergeEditor の BuildItemBox・BuildPartnerBox）。
 * 品目は休止していないものを 並び順 → 名前、仕入先は自組織でない仕入先（休止中も含む）を 作成日の新しい順 → 名前。
 * 保存済みのグループの表示品目・表示仕入先が一覧に無ければ extra として先頭に足す（WinUI はその行にだけ足す。画面が行ごとに選ぶ。
 * 画面で新しく作ったグループの分は明細の名前で出す）
 */
async function readPrintLayoutOptions(db: Db, layout: PrintLayout): Promise<PrintLayoutOptions> {
  const [itemRows, supplierRows] = await Promise.all([
    db
      .select({ id: items.id, name: items.name })
      .from(items)
      .where(eq(items.isSuspended, false))
      .orderBy(asc(items.sortOrder), asc(items.name), asc(items.id)),
    db
      .select({ id: partners.id, name: partners.name })
      .from(partners)
      .where(and(eq(partners.isSupplier, true), eq(partners.isSystemCompany, false)))
      .orderBy(desc(partners.createdAt), asc(partners.name), asc(partners.id)),
  ]);
  const withSaved = async (
    base: { id: string; name: string }[],
    table: typeof items | typeof partners,
    saved: (string | null)[],
  ): Promise<Choice[]> => {
    const rows = base.map((r) => ({ ...r, extra: false }));
    const missing = [...new Set(saved.filter((id): id is string => id !== null && !rows.some((r) => r.id === id)))];
    if (missing.length === 0) return rows;
    const found = await db.select({ id: table.id, name: table.name }).from(table).where(inArray(table.id, missing));
    return [...missing.flatMap((id) => found.filter((e) => e.id === id).map((e) => ({ ...e, extra: true }))), ...rows];
  };
  return {
    items: await withSaved(
      itemRows,
      items,
      layout.mergeGroups.map((g) => g.displayItemId),
    ),
    suppliers: await withSaved(
      supplierRows,
      partners,
      layout.mergeGroups.map((g) => g.displayPartnerId),
    ),
  };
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
        /** 印刷内容調整の品目・仕入先の選択肢。請求だけ（支払は null） */
        printLayoutOptions: PrintLayoutOptions | null;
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
        /** 取り消していない相殺（日付 → id） */
        offsets: OffsetCardRow[];
        /** 相殺の選択のダイアログ。ownRoom は相殺上限 */
        offsetDialog: { clearingAmount: number; ownRoom: number; candidates: OffsetCandidate[] };
        /** 取り消していない繰越（日付 → id） */
        carryovers: CarryoverCardRow[];
        /** 繰越の取込の候補（帯とダイアログ。列の差額） */
        carryoverCandidates: CarryoverCandidate[];
        /** 繰越（受入 − 払出。列の値）。入力中のプレビューに入れる */
        carryoverAmount: number;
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

/** 仕入・販売の相殺の超過の確認の材料: 取り消していない相殺の最新の額の合計・列の清算額・相殺上限（offsetCapacities）。相殺が無い・null（新規）は null */
export async function readOffsetGuard(db: Db, unitId: string | null): Promise<OffsetGuard | null> {
  if (unitId === null) return null;
  const [row] = await db.execute<{ id: string; offsetTotal: number; clearingAmount: number }>(sql`
    SELECT u.id, sum(${offsetAmounts.amount})::integer AS "offsetTotal", u.clearing_amount AS "clearingAmount"
    FROM ${settlementUnits} u
    JOIN ${offsets} ON (${offsets.receivableUnitId} = u.id OR ${offsets.payableUnitId} = u.id) AND NOT ${offsets.cancelled}
    JOIN ${offsetAmounts} ON ${offsetAmounts.offsetId} = ${offsets.id}
    WHERE u.id = ${unitId}
    GROUP BY u.id, u.clearing_amount`);
  if (!row) return null;
  const capacity = await offsetCapacities(db, [row], await readLiveCarryovers(db, [unitId]));
  return { offsetTotal: row.offsetTotal, clearingAmount: row.clearingAmount, capacity: capacity.get(unitId)! };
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
          printLayoutOptions:
            side === "receivable" ? await readPrintLayoutOptions(db, parseLayout(unit.printLayout)) : null,
          adjustments,
          targetAmount: unit.targetAmount,
          difference: unit.difference,
          partnerBalance: await readPartnerBalance(db, unit.partnerId, side),
          allocations: await readUnitAllocations(db, unit.id),
          cashEntries: await readUnitCashEntries(db, unit.id),
          amountUnconfirmed: await hasUnconfirmedLine(db, unit.id),
          ...(await readOffsetView(db, unit)),
          carryovers: await readCarryoverRows(db, unit.id),
          carryoverCandidates: await readCarryoverCandidates(db, unit),
          carryoverAmount: unit.carryoverAmount,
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
