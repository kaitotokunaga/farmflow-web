// 責務: 精算の表の読み取り。取引先ごとの請求／支払の差額の合計（SQL の集計）と、1 取引先の請求／支払・相殺の組・入金／出金の未充当（見込み用。ロックしない）
import "server-only";

import { and, asc, eq, gt, isNull, or, sql } from "drizzle-orm";

import type { DateOnly } from "@/core/primitives";
import { getDb, type Db } from "@/platform/db/client";
import { cashEntries, partners, settlementUnits } from "@/platform/db/schema";

import type { FifoSource } from "../rules/cash";
import type { Side } from "../rules/settlement-close";

import { isUnconfirmedUnit, ownEntries, readLockedSources } from "./cash-state";
import { readLiveOffsets } from "./rebalance";

export type SettlementBoardRow = {
  partnerId: string;
  partnerName: string;
  receivable: number;
  payable: number;
  net: number;
  oldestIssueDate: DateOnly | null;
};

export type SettlementBoardUnit = {
  id: string;
  version: number;
  unitNumber: string;
  name: string;
  issueDate: DateOnly;
  difference: number;
  amountUnconfirmed: boolean;
};

export type SettlementBoardPartner = {
  partnerId: string;
  partnerName: string;
  receivables: SettlementBoardUnit[];
  payables: SettlementBoardUnit[];
  linked: { receivableId: string; payableId: string }[];
  sources: Record<Side, { sources: FifoSource[]; balance: number }>;
};

/** 表に出す行: 削除していない請求／支払のうち、差額 > 0 か清算重量が未確定のもの。合計に入れるのは差額 > 0 で未確定でないものだけ */
const boardUnits = (db: Db) => {
  const unconfirmed = isUnconfirmedUnit(db, settlementUnits.id);
  const counted = and(gt(settlementUnits.difference, 0), sql`not ${unconfirmed}`)!;
  return {
    unconfirmed,
    counted,
    shown: and(isNull(settlementUnits.voidedAt), or(gt(settlementUnits.difference, 0), unconfirmed))!,
  };
};

export async function listSettlementBoard(db: Db = getDb()): Promise<SettlementBoardRow[]> {
  const { counted, shown } = boardUnits(db);
  const total = (side: Side) =>
    sql<number>`coalesce(sum(${settlementUnits.difference}) filter (where ${settlementUnits.side} = ${side} and ${counted}), 0)::integer`.mapWith(
      Number,
    );
  const receivable = total("receivable");
  const payable = total("payable");
  const rows = await db
    .select({
      partnerId: partners.id,
      partnerName: partners.name,
      receivable,
      payable,
      oldestIssueDate: sql<DateOnly | null>`min(${settlementUnits.issueDate}) filter (where ${counted})`,
    })
    .from(settlementUnits)
    .innerJoin(partners, eq(partners.id, settlementUnits.partnerId))
    .where(shown)
    .groupBy(partners.id, partners.name)
    .orderBy(sql`abs(${receivable} - ${payable}) desc`, asc(partners.name), asc(partners.id));
  return rows.map((r) => ({ ...r, net: r.receivable - r.payable }));
}

export async function getSettlementBoardPartner(
  partnerId: string,
  db: Db = getDb(),
): Promise<SettlementBoardPartner | null> {
  const [partner] = await db.select({ name: partners.name }).from(partners).where(eq(partners.id, partnerId));
  if (!partner) return null;
  const { unconfirmed, shown } = boardUnits(db);
  const units = await db
    .select({
      id: settlementUnits.id,
      side: settlementUnits.side,
      version: settlementUnits.version,
      unitNumber: settlementUnits.unitNumber,
      name: settlementUnits.name,
      issueDate: settlementUnits.issueDate,
      difference: settlementUnits.difference,
      amountUnconfirmed: sql<boolean>`${unconfirmed}`,
    })
    .from(settlementUnits)
    .where(and(eq(settlementUnits.partnerId, partnerId), shown))
    .orderBy(asc(settlementUnits.issueDate), sql`${settlementUnits.unitNumber} COLLATE "C"`);
  const ids = new Set(units.map((u) => u.id));
  const linked = (ids.size === 0 ? [] : await readLiveOffsets(db, [...ids]))
    .filter((o) => ids.has(o.receivableUnitId) && ids.has(o.payableUnitId))
    .map((o) => ({ receivableId: o.receivableUnitId, payableId: o.payableUnitId }));
  const sourcesOf = async (side: Side) => {
    const entries = await db
      .select({ id: cashEntries.id })
      .from(cashEntries)
      .where(ownEntries(partnerId, side))
      .orderBy(asc(cashEntries.id));
    return readLockedSources(
      db,
      partnerId,
      side,
      entries.map((e) => e.id),
    );
  };
  const of = (side: Side) => units.filter((u) => u.side === side).map(({ side: _, ...u }) => u);
  return {
    partnerId,
    partnerName: partner.name,
    receivables: of("receivable"),
    payables: of("payable"),
    linked,
    sources: { receivable: await sourcesOf("receivable"), payable: await sourcesOf("payable") },
  };
}
