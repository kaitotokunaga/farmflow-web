// 責務: 帳票（請求書・支払明細書）の読み取り。今の行で判定し、最新の版とその時点の値（取引先・組織情報・充当・繰越の元・相殺の相手）を読んで
//       buildPrintDocument に渡す（印刷 A 設計 §4.1・§4.2。WinUI SettlementPrintAssembler.Build）
import "server-only";

import { and, desc, eq, inArray, sql } from "drizzle-orm";

import { getCompanyPrintProfile } from "@/features/masters";
import { getDb, type Db } from "@/platform/db/client";
import { carryovers, cashAllocations, partners, settlementUnitVersions, settlementUnits } from "@/platform/db/schema";

import { cashCarryoverApplied } from "../rules/carryover";
import { buildPrintDocument, type PrintDocument } from "../rules/print-document";
import type { Side } from "../rules/settlement-close";
import { settlementVersionSnapshot } from "../rules/version-snapshot";

import { hasUnconfirmedLine, readUnitAllocations } from "./cash-state";
import { readLiveOffsets } from "./rebalance";

export type PrintDocumentResult =
  | { status: "ok"; document: PrintDocument }
  /** 無い・側が違う・取り消し済み */
  | { status: "not_found" }
  /** 支払で清算重量が未確定 */
  | { status: "weight_unconfirmed" }
  /** 最新の版に lines が無い（旧のリビジョンの列だけの版） */
  | { status: "no_lines" };

// C# の string.CompareOrdinal（UTF-16 コード単位の順）
const ordinal = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** 生きている相殺の相手の番号（trim・空を除く・重複なし・序数順。WinUI CollectOffsetCounterpartUnitNumbers） */
async function readOffsetCounterpartNumbers(db: Db, unitId: string): Promise<string[]> {
  const ids = (await readLiveOffsets(db, [unitId])).map((o) =>
    o.receivableUnitId === unitId ? o.payableUnitId : o.receivableUnitId,
  );
  if (ids.length === 0) return [];
  const rows = await db
    .select({ id: settlementUnits.id, unitNumber: settlementUnits.unitNumber })
    .from(settlementUnits)
    .where(inArray(settlementUnits.id, ids));
  const numberOf = new Map(rows.map((r) => [r.id, r.unitNumber.trim()]));
  // 並べ替える前は相殺の順（日付 → id）。DB の行の順に頼らない
  return [...new Set(ids.map((id) => numberOf.get(id) ?? "").filter((n) => n !== ""))].sort(ordinal);
}

/**
 * 繰越の元（取り消していない繰越で先 = unitId のものの元、重複なし）の対象額の合計と、取り消していない充当の合計
 * （WinUI ComputeCarryoverSourceSnapshot: 元の ComputeTargetAmount と ComputeAllocatedCashTotal）。対象額は締めた列を読む
 */
async function readCarryoverSource(db: Db, unitId: string) {
  const sourceIds = db
    .selectDistinct({ id: carryovers.fromUnitId })
    .from(carryovers)
    .where(and(eq(carryovers.toUnitId, unitId), eq(carryovers.cancelled, false)));
  const sum = (col: typeof settlementUnits.targetAmount | typeof cashAllocations.amount) =>
    sql<number>`coalesce(sum(${col}), 0)::integer`.mapWith(Number);
  const [[target], [cash]] = await Promise.all([
    db
      .select({ total: sum(settlementUnits.targetAmount) })
      .from(settlementUnits)
      .where(inArray(settlementUnits.id, sourceIds)),
    db
      .select({ total: sum(cashAllocations.amount) })
      .from(cashAllocations)
      .where(and(inArray(cashAllocations.settlementUnitId, sourceIds), eq(cashAllocations.cancelled, false))),
  ]);
  return { previousSettlementAmount: target.total, previousCashAmount: cash.total };
}

/** 帳票の値。取引先は停止中でも読む */
export async function getPrintDocument(side: Side, id: string, db: Db = getDb()): Promise<PrintDocumentResult> {
  const [unit] = await db.select().from(settlementUnits).where(eq(settlementUnits.id, id));
  if (!unit || unit.side !== side || unit.voidedAt !== null) return { status: "not_found" };
  if (side === "payable" && (await hasUnconfirmedLine(db, id))) return { status: "weight_unconfirmed" };

  const [latest] = await db
    .select({ snapshot: settlementUnitVersions.snapshot })
    .from(settlementUnitVersions)
    .where(eq(settlementUnitVersions.unitId, id))
    .orderBy(desc(settlementUnitVersions.version))
    .limit(1);
  const snapshot = latest ? settlementVersionSnapshot.parse(latest.snapshot) : null;
  if (snapshot?.lines === undefined) return { status: "no_lines" };

  const [[partner], company, allocations, carryoverSource, offsetCounterpartNumbers] = await Promise.all([
    db
      .select({
        name: partners.name,
        postalCode: partners.postalCode,
        address: partners.address,
        phone: partners.phone,
        hasInvoiceRegistration: partners.hasInvoiceRegistration,
        invoiceRegistrationNumber: partners.invoiceRegistrationNumber,
        invoiceEffectiveFrom: partners.invoiceEffectiveFrom,
      })
      .from(partners)
      .where(eq(partners.id, unit.partnerId)),
    getCompanyPrintProfile(db),
    readUnitAllocations(db, id),
    readCarryoverSource(db, id),
    readOffsetCounterpartNumbers(db, id),
  ]);
  const applied = cashCarryoverApplied(allocations);

  return {
    status: "ok",
    document: buildPrintDocument({
      unit: {
        side,
        unitNumber: unit.unitNumber,
        issueDate: unit.issueDate,
        transferDueDate: unit.transferDueDate,
        sealChoice: unit.sealChoice,
        memo: unit.memo,
      },
      snapshot,
      partner: partner ?? null,
      company,
      carryoverSource,
      cashCarryover:
        side === "receivable" ? { receipt: applied, disbursement: 0 } : { receipt: 0, disbursement: applied },
      offsetCounterpartNumbers,
    }),
  };
}
