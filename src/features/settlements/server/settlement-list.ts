// 責務: 請求／支払の一覧の読み出し（絞り込み・ページ送りは SQL で）とサマリ、絞り込みの取引先の候補。設計 §6.2
import "server-only";

import { and, asc, desc, eq, exists, gte, ilike, isNull, lte, ne, not, or, sql, type SQL } from "drizzle-orm";

import { addDays, addMonths } from "@/core/date-only";
import { ALL_PERIOD, escapeLike, type ListSummary } from "@/core/list-query";
import type { DateOnly } from "@/core/primitives";
import { getDb, type Db } from "@/platform/db/client";
import {
  cashAllocations,
  cashEntries,
  partners,
  purchaseDocuments,
  purchaseLines,
  settlementUnits,
} from "@/platform/db/schema";

import type { DeliveryStatus } from "../rules/delivery-status";
import type { CashProgress, Side } from "../rules/settlement-close";
import type { SettlementListFilter } from "../rules/settlement-list";

export const PAGE_SIZE = 50;

export type SettlementListRow = {
  id: string;
  version: number;
  unitNumber: string;
  issueDate: string;
  name: string;
  partnerName: string;
  memo: string | null;
  targetAmount: number;
  /** 入金繰越額（充当日が入金日より後の充当の和。一覧の金額から引く。F-052） */
  cashCarryover: number;
  difference: number;
  amountUnconfirmed: boolean;
  deliveryStatus: DeliveryStatus;
  needsSettlement: boolean;
  cashProgress: CashProgress;
};

/** 金額が未確定: 支払で、所属の仕入に清算重量が未確定（数量 NULL）の明細がある（WinUI QueryWeightUnconfirmedPurchaseIds） */
function unconfirmed(db: Db): SQL {
  return and(
    eq(settlementUnits.side, "payable"),
    exists(
      db
        .select({ one: sql`1` })
        .from(purchaseDocuments)
        .innerJoin(purchaseLines, eq(purchaseLines.documentId, purchaseDocuments.id))
        .where(and(eq(purchaseDocuments.settlementUnitId, settlementUnits.id), isNull(purchaseLines.quantity))),
    ),
  )!;
}

/** 入金繰越額（rules/carryover の cashCarryoverApplied と同じ式）。一覧とサマリで同じ */
function carryover(db: Db): SQL<number> {
  return sql<number>`coalesce((${db
    .select({ s: sql`sum(${cashAllocations.amount})` })
    .from(cashAllocations)
    .innerJoin(cashEntries, eq(cashEntries.id, cashAllocations.cashEntryId))
    .where(
      and(
        eq(cashAllocations.settlementUnitId, settlementUnits.id),
        sql`${cashAllocations.allocationDate} > ${cashEntries.entryDate}`,
        eq(cashAllocations.cancelled, false),
        eq(cashEntries.cancelled, false),
        sql`${cashEntries.amount} > 0`,
      ),
    )}), 0)::integer`.mapWith(Number);
}

function statusClause(db: Db, status: SettlementListFilter["status"]): SQL[] {
  switch (status) {
    case null:
      return [];
    // 決済の表示（cashDisplayLabel）と同じ条件
    case "open":
      return [or(unconfirmed(db), ne(settlementUnits.difference, 0))!];
    case "paid":
      return [not(unconfirmed(db)), eq(settlementUnits.difference, 0)];
    case "needs_settlement":
      return [eq(settlementUnits.needsSettlement, true)];
    default:
      return [eq(settlementUnits.deliveryStatus, status)];
  }
}

/** 一覧と件数で共通の where（側・取消・期間・取引先・状態・キーワード） */
function listWhere(db: Db, side: Side, f: SettlementListFilter): SQL {
  const pattern = `%${escapeLike(f.q)}%`;
  return and(
    eq(settlementUnits.side, side),
    isNull(settlementUnits.voidedAt),
    gte(settlementUnits.issueDate, f.from),
    lte(settlementUnits.issueDate, f.to),
    ...(f.partnerId ? [eq(settlementUnits.partnerId, f.partnerId)] : []),
    ...statusClause(db, f.status),
    ...(f.q
      ? [
          or(
            ilike(settlementUnits.unitNumber, pattern),
            ilike(settlementUnits.name, pattern),
            ilike(partners.name, pattern),
            ilike(settlementUnits.memo, pattern),
            ilike(settlementUnits.internalMemo, pattern),
          )!,
        ]
      : []),
  )!;
}

export async function listSettlementUnits(
  side: Side,
  f: SettlementListFilter,
  db: Db = getDb(),
): Promise<{ rows: SettlementListRow[]; hasNext: boolean }> {
  const rows = await db
    .select({
      id: settlementUnits.id,
      version: settlementUnits.version,
      unitNumber: settlementUnits.unitNumber,
      issueDate: settlementUnits.issueDate,
      name: settlementUnits.name,
      partnerName: partners.name,
      memo: settlementUnits.memo,
      targetAmount: settlementUnits.targetAmount,
      cashCarryover: carryover(db),
      difference: settlementUnits.difference,
      amountUnconfirmed: sql<boolean>`${unconfirmed(db)}`,
      deliveryStatus: settlementUnits.deliveryStatus,
      needsSettlement: settlementUnits.needsSettlement,
      cashProgress: settlementUnits.cashProgress,
    })
    .from(settlementUnits)
    .innerJoin(partners, eq(partners.id, settlementUnits.partnerId))
    .where(listWhere(db, side, f))
    .orderBy(desc(settlementUnits.issueDate), desc(settlementUnits.unitNumber))
    .limit(PAGE_SIZE + 1)
    .offset((f.page - 1) * PAGE_SIZE);
  return { rows: rows.slice(0, PAGE_SIZE), hasNext: rows.length > PAGE_SIZE };
}

/** ホーム用: 全期間の要精算・未交付・再交付必要の件数。一覧の同じ状態の絞り込みと同じ条件（listWhere / statusClause） */
export async function countSettlementUnitsByStatus(
  side: Side,
  db: Db = getDb(),
): Promise<{ needsSettlement: number; undelivered: number; needsRedelivery: number }> {
  const base: SettlementListFilter = { ...ALL_PERIOD, partnerId: null, status: null, q: "", page: 1 };
  const count = (status: NonNullable<SettlementListFilter["status"]>) =>
    sql<string>`count(*) filter (where ${and(...statusClause(db, status))})`;
  const [r] = await db
    .select({
      needsSettlement: count("needs_settlement"),
      undelivered: count("undelivered"),
      needsRedelivery: count("needs_redelivery"),
    })
    .from(settlementUnits)
    .innerJoin(partners, eq(partners.id, settlementUnits.partnerId))
    .where(listWhere(db, side, base));
  return {
    needsSettlement: Number(r.needsSettlement),
    undelivered: Number(r.undelivered),
    needsRedelivery: Number(r.needsRedelivery),
  };
}

/**
 * サマリ（WinUI List.xaml.cs ReloadSummaryAsync）。当月・前月は発行日がその月、未決済は cash_progress が paid でないもの。
 * 金額は未確定でない対象額の和、未確定は件数だけ。絞り込みとは独立
 */
export async function getSettlementSummary(
  side: Side,
  today: DateOnly,
  db: Db = getDb(),
): Promise<{ month: ListSummary; prevMonth: ListSummary; open: ListSummary }> {
  const monthStart = `${today.slice(0, 7)}-01`;
  const prevStart = addMonths(monthStart, -1);
  const monthEnd = addDays(addMonths(monthStart, 1), -1);
  const isUnconfirmed = unconfirmed(db);
  const carry = carryover(db);
  const inRange = (from: string, to: string) => sql`${settlementUnits.issueDate} between ${from} and ${to}`;
  // count・sum は bigint / numeric なので文字列で届く
  const agg = (cond: SQL) => ({
    count: sql<string>`count(*) filter (where ${cond})`,
    unconfirmedCount: sql<string>`count(*) filter (where ${cond} and ${isUnconfirmed})`,
    taxExcluded: sql<string>`coalesce(sum(${settlementUnits.targetAmount} - ${carry}) filter (where ${cond} and not ${isUnconfirmed}), 0)`,
  });
  const [r] = await db
    .select({
      month: agg(inRange(monthStart, monthEnd)),
      prevMonth: agg(inRange(prevStart, addDays(monthStart, -1))),
      open: agg(sql`${settlementUnits.cashProgress} <> 'paid'`),
    })
    .from(settlementUnits)
    .where(and(eq(settlementUnits.side, side), isNull(settlementUnits.voidedAt)));
  const toSummary = (s: { count: string; unconfirmedCount: string; taxExcluded: string }): ListSummary => ({
    count: Number(s.count),
    unconfirmedCount: Number(s.unconfirmedCount),
    taxExcluded: Number(s.taxExcluded),
    taxIncluded: 0,
  });
  return { month: toSummary(r.month), prevMonth: toSummary(r.prevMonth), open: toSummary(r.open) };
}

/** 絞り込み・詳細の取引先の候補: 自組織を除く得意先／仕入先。登録の新しい順 → 名前（WinUI LoadPartners と同じく停止中も除かない） */
export async function listSettlementPartners(side: Side, db: Db = getDb()): Promise<{ id: string; name: string }[]> {
  return db
    .select({ id: partners.id, name: partners.name })
    .from(partners)
    .where(
      and(
        eq(partners.isSystemCompany, false),
        side === "receivable" ? eq(partners.isCustomer, true) : eq(partners.isSupplier, true),
      ),
    )
    .orderBy(desc(partners.createdAt), asc(partners.name));
}
