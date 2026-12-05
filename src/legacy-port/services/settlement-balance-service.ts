// 責務: 請求／支払の対象額 Snapshot・三軸ステータス・TX 連動（現金 TX は書き換えない）。WinUI 版 SettlementBalanceService（FarmFlow.Domain/Services/SettlementBalanceService.cs）
//     多重定義は省略可能な引数か、名前（…InStore／…FromProgress／…FromSettled）で分ける。
//     Guid.NewGuid()／UtcNow は store.newId()／store.now。InvalidOperationException は Error。
//     store は型だけを参照する（store がこのファイルを実行時に読むため、循環を作らない）。
import type { AppDataStore } from "../abstractions/app-data-store";
import { DEFAULT_DATE_ONLY, toYearMonth } from "@/core/date-only";
import {
  CashDisplayStatus,
  CashProgressStatus,
  CashStatus,
  InclusionStatus,
  PartnerBalanceKind,
  PurchaseKind,
  ReconciliationStatus,
  SettlementEntryKind,
  SettlementUnitKind,
} from "../enums/domain-enums";
import {
  createSettlementAllocation,
  createSettlementEntry,
  createSettlementOffsetGeneration,
  createSettlementRefundAllocation,
  createSettlementUnitTaxBucket,
  isCashSettled,
} from "../entities/inventory-and-settlements";
import type {
  SettlementAllocation,
  SettlementEntry,
  SettlementRefundAllocation,
  SettlementUnit,
} from "../entities/inventory-and-settlements";
import { createCashEntryBreakdown, createCashEntryClaimLine, createCashEntryRefundLine } from "../models/read-models";
import type {
  CashEntryBreakdown,
  CashEntryClaimLine,
  CashEntryRefundLine,
  RefundFactChoice,
} from "../models/read-models";
import type { DateOnly } from "@/core/primitives";
import { EMPTY_GUID } from "../system-partners";
import * as DeliveryStatusRules from "./delivery-status-rules";
import { isPayableWeightUnconfirmed } from "./purchase-weight-service";
import { SettlementDocumentLookup } from "./settlement-document-lookup";
import * as SettlementTaxService from "./settlement-tax-service";

export type CarryoverSummaryLine = { label: string; amount: number };
/** 相殺の相手と最新額。論理 ID を維持し、額の変化は世代を積む。外した相手は取消マーク。 */
export type OffsetSelection = { counterpartUnitId: string; amount: number };

/** 文字列の順序比較。Guid は小文字の 16 進なので、C# の Guid.CompareTo と同じ順になる */
const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const nf = new Intl.NumberFormat("ja-JP");
/** .NET の N0（ja-JP）。Intl は -0 を "-0" と出すので + 0 で 0 にする */
const n0 = (n: number): string => nf.format(n + 0);
const byEntryDateThenId = (a: SettlementEntry, b: SettlementEntry): number =>
  cmp(a.entryDate, b.entryDate) || cmp(a.id, b.id);

export const toInclusionStatus = (linked: boolean): InclusionStatus =>
  linked ? InclusionStatus.Included : InclusionStatus.NotIncluded;

/** 表示は決済ステータス（未決済／決済済み）。C# の (unit) と (unit, hasOutgoingCarryover) */
export const toCashDisplayStatus = (unit: SettlementUnit): CashDisplayStatus =>
  unit.cashProgress === CashProgressStatus.Paid ? CashDisplayStatus.Paid : CashDisplayStatus.Unpaid;

/** C# の (progress, recon) 系。表示は決済の進み具合だけで決まる */
export const toCashDisplayStatusFromProgress = (progress: CashProgressStatus): CashDisplayStatus =>
  progress === CashProgressStatus.Paid ? CashDisplayStatus.Paid : CashDisplayStatus.Unpaid;

export function toCashDisplayStatusInStore(store: AppDataStore, unit: SettlementUnit): CashDisplayStatus {
  const amountUnconfirmed = unit.kind === SettlementUnitKind.Payable && isPayableWeightUnconfirmed(store, unit);
  if (amountUnconfirmed) return CashDisplayStatus.Unpaid;
  return unit.difference === 0 ? CashDisplayStatus.Paid : CashDisplayStatus.Unpaid;
}

export const toCashStatus = (progress: CashProgressStatus): CashStatus =>
  progress === CashProgressStatus.Paid ? CashStatus.Settled : CashStatus.Open;

export const toCashStatusFromSettled = (cashSettled: boolean): CashStatus =>
  cashSettled ? CashStatus.Settled : CashStatus.Open;

export const computeDocumentsTotal = (
  store: AppDataStore,
  unit: SettlementUnit,
  documents?: SettlementDocumentLookup,
): number => SettlementTaxService.computeDocumentsTaxExcluded(store, unit, documents);

export const computeAdjustmentTotal = (unit: SettlementUnit): number =>
  SettlementTaxService.computeAdjustmentsTaxExcluded(unit);

export const computeAdjustmentTotalInStore = (store: AppDataStore, unit: SettlementUnit): number =>
  SettlementTaxService.computeAdjustmentsTaxExcludedInStore(store, unit);

/** 相殺前の清算額（税率別税計算後の税込相当）。 */
export const computeGrossAmount = (
  store: AppDataStore,
  unit: SettlementUnit,
  documents?: SettlementDocumentLookup,
): number => SettlementTaxService.computeClearing(store, unit, documents).clearingAmount;

/** 請求対象額／支払対象額＝清算額−相殺＋繰越。 */
export const computeTargetAmount = (store: AppDataStore, unit: SettlementUnit): number =>
  computeGrossAmount(store, unit) - computeOffsetTotal(store, unit) + computeCarryoverAccepted(store, unit);

/** 追加の相殺可能額（相殺上限 − 既存相殺）。 */
export const computeAvailableAmount = (store: AppDataStore, unit: SettlementUnit): number =>
  Math.max(0, computeOffsetCapacity(store, unit) - computeOffsetTotal(store, unit));

/** 相殺上限＝max(0, 清算＋繰越−入金／支払累計)。 */
export const computeOffsetCapacity = (store: AppDataStore, unit: SettlementUnit): number =>
  Math.max(
    0,
    computeGrossAmount(store, unit) + computeCarryoverAccepted(store, unit) - computeAllocatedCashTotal(store, unit),
  );

/** touchingUnitId に関わる相殺をすべて除外した相殺可能額。 */
export function computeAvailableAmountExcludingOffsetsTouching(
  store: AppDataStore,
  unit: SettlementUnit,
  touchingUnitId: string,
): number {
  let other = 0;
  for (const entry of findOffsetEntries(store, unit)) {
    if (entry.isCancelled) continue;
    if (entry.receivableUnitId === touchingUnitId || entry.payableUnitId === touchingUnitId) continue;
    other += currentOffsetAmount(store, entry);
  }
  return Math.max(0, computeOffsetCapacity(store, unit) - other);
}

export function computeOffsetTotal(store: AppDataStore, unit: SettlementUnit): number {
  let offsets = 0;
  for (const entry of store.querySettlementsForUnit(unit.id)) {
    if (entry.kind !== SettlementEntryKind.Offset || entry.isCancelled) continue;
    if (unit.kind === SettlementUnitKind.Receivable && entry.receivableUnitId === unit.id)
      offsets += currentOffsetAmount(store, entry);
    else if (unit.kind === SettlementUnitKind.Payable && entry.payableUnitId === unit.id)
      offsets += currentOffsetAmount(store, entry);
  }
  return offsets;
}

/** 繰越の受入（先として正、元として負）。 */
export function computeCarryoverAccepted(store: AppDataStore, unit: SettlementUnit): number {
  let total = 0;
  for (const entry of store.querySettlementsForUnit(unit.id)) {
    if (entry.kind !== SettlementEntryKind.Carryover || entry.isCancelled) continue;
    if (entry.carryoverToUnitId === unit.id) total += entry.amount;
    if (entry.carryoverFromUnitId === unit.id) total -= entry.amount;
  }
  return total;
}

/** 未充当入金／未充当出金からの充当額（原資日より後日に充当された分）。 */
export function computeCashCarryoverApplied(
  store: AppDataStore,
  unit: SettlementUnit,
): { receiptCarryoverAppliedAmount: number; disbursementCarryoverAppliedAmount: number } {
  let receipt = 0;
  let disbursement = 0;
  for (const allocation of store.queryAllocationsForUnit(unit.id)) {
    if (allocation.isCancelled) continue;
    if (unit.kind === SettlementUnitKind.Receivable && allocation.receivableUnitId !== unit.id) continue;
    if (unit.kind === SettlementUnitKind.Payable && allocation.payableUnitId !== unit.id) continue;

    const entry = store.findSettlement(allocation.entryId);
    if (entry === null || entry.isCancelled || entry.amount <= 0) continue;

    const allocationDate = allocationDateOf(store, allocation);
    if (allocationDate <= entry.entryDate) continue;

    if (entry.kind === SettlementEntryKind.Receipt) receipt += allocation.amount;
    else if (entry.kind === SettlementEntryKind.Disbursement) disbursement += allocation.amount;
  }
  return { receiptCarryoverAppliedAmount: receipt, disbursementCarryoverAppliedAmount: disbursement };
}

/** 当該ユニットへの繰越受入（元番号付き）。金額は正の絶対値。 */
export function computeCarryoverReceiveLines(store: AppDataStore, unit: SettlementUnit): CarryoverSummaryLine[] {
  const lines: CarryoverSummaryLine[] = [];
  for (const entry of store.querySettlementsForUnit(unit.id)) {
    if (entry.kind !== SettlementEntryKind.Carryover || entry.isCancelled) continue;
    if (entry.carryoverToUnitId !== unit.id) continue;
    if (entry.carryoverFromUnitId === null) continue;
    const number = store.findSettlementUnit(entry.carryoverFromUnitId)?.unitNumber ?? "—";
    lines.push({ label: `${number} からの繰越額`, amount: entry.amount });
  }
  return lines;
}

/** 当該ユニットからの繰越払出（先番号付き）。金額は正の絶対値。 */
export function computeCarryoverPayoutLines(store: AppDataStore, unit: SettlementUnit): CarryoverSummaryLine[] {
  const lines: CarryoverSummaryLine[] = [];
  for (const entry of store.querySettlementsForUnit(unit.id)) {
    if (entry.kind !== SettlementEntryKind.Carryover || entry.isCancelled) continue;
    if (entry.carryoverFromUnitId !== unit.id) continue;
    if (entry.carryoverToUnitId === null) continue;
    const number = store.findSettlementUnit(entry.carryoverToUnitId)?.unitNumber ?? "—";
    lines.push({ label: `${number} への繰越額`, amount: entry.amount });
  }
  return lines;
}

/** 入金／支払累計（当該請求／支払への有効な充当合計）。 */
export function computeAllocatedCashTotal(store: AppDataStore, unit: SettlementUnit): number {
  let total = 0;
  for (const allocation of store.queryAllocationsForUnit(unit.id)) {
    if (allocation.isCancelled) continue;
    if (unit.kind === SettlementUnitKind.Receivable && allocation.receivableUnitId === unit.id)
      total += allocation.amount;
    else if (unit.kind === SettlementUnitKind.Payable && allocation.payableUnitId === unit.id)
      total += allocation.amount;
  }
  return total;
}

export function deriveCashProgress(
  targetAmount: number,
  cashPosted: number,
  hasBeenFullySettled = false,
  amountUnconfirmed = false,
): CashProgressStatus {
  if (amountUnconfirmed) return cashPosted > 0 ? CashProgressStatus.Partial : CashProgressStatus.Unpaid;

  const difference = targetAmount - cashPosted;
  if (difference === 0) return CashProgressStatus.Paid;
  if (cashPosted === 0 && targetAmount > 0) return CashProgressStatus.Unpaid;
  if (cashPosted === 0 && targetAmount <= 0) return CashProgressStatus.Paid;
  if (difference < 0) return hasBeenFullySettled ? CashProgressStatus.Paid : CashProgressStatus.Partial;
  return CashProgressStatus.Partial;
}

export function deriveReconciliation(difference: number, hasBeenFullySettled: boolean): ReconciliationStatus {
  if (difference <= 0) return ReconciliationStatus.Normal;
  return hasBeenFullySettled ? ReconciliationStatus.NeedsSettlement : ReconciliationStatus.Normal;
}

export const hasExcessOffsets = (store: AppDataStore, unit: SettlementUnit): boolean =>
  computeOffsetTotal(store, unit) > computeOffsetCapacity(store, unit);

export function recalculateUnit(
  store: AppDataStore,
  unit: SettlementUnit,
  documents: SettlementDocumentLookup = SettlementDocumentLookup.forUnit(store, unit),
): void {
  const counterparts = rebalanceOffsets(store, unit);
  applyDerivedAmounts(store, unit, documents);
  if (unit.difference < 0) {
    unallocateExcess(store, unit, -unit.difference);
    applyDerivedAmounts(store, unit, documents);
  }

  for (const counterpart of counterparts)
    applyDerivedAmounts(store, counterpart, SettlementDocumentLookup.forUnit(store, counterpart));
}

export function rebalanceOffsets(store: AppDataStore, seed: SettlementUnit): SettlementUnit[] {
  const connected = new Map<string, SettlementUnit>([[seed.id, seed]]);
  const queue: SettlementUnit[] = [seed];
  while (queue.length > 0) {
    const current = queue.shift()!;
    for (const counterpart of findOffsetCounterparts(store, current)) {
      if (connected.has(counterpart.id)) continue;
      connected.set(counterpart.id, counterpart);
      queue.push(counterpart);
    }
  }

  const seenOffsetIds = new Set<string>();
  const offsets: SettlementEntry[] = [];
  for (const unit of connected.values()) {
    for (const entry of findOffsetEntries(store, unit)) {
      if (entry.isCancelled) continue;
      if (!seenOffsetIds.has(entry.id)) {
        seenOffsetIds.add(entry.id);
        offsets.push(entry);
      }
    }
  }

  for (const entry of [...offsets].sort(byEntryDateThenId)) {
    if (entry.receivableUnitId === null || entry.payableUnitId === null) continue;
    const receivable = connected.get(entry.receivableUnitId);
    const payable = connected.get(entry.payableUnitId);
    if (receivable === undefined || payable === undefined) continue;

    const current = currentOffsetAmount(store, entry);
    const recvOther = computeOffsetTotal(store, receivable) - current;
    const payOther = computeOffsetTotal(store, payable) - current;
    const recvRoom = Math.max(0, computeOffsetCapacity(store, receivable) - recvOther);
    const payRoom = Math.max(0, computeOffsetCapacity(store, payable) - payOther);
    const nextAmount = Math.min(recvRoom, payRoom);
    if (nextAmount !== current) pushOffsetGeneration(store, entry, nextAmount);
  }

  return [...connected.values()].filter((u) => u.id !== seed.id);
}

export const adjustExcessOffsets = (store: AppDataStore, unit: SettlementUnit): SettlementUnit[] =>
  rebalanceOffsets(store, unit);

function applyDerivedAmounts(
  store: AppDataStore,
  unit: SettlementUnit,
  documents: SettlementDocumentLookup = SettlementDocumentLookup.forUnit(store, unit),
): void {
  const clearing = SettlementTaxService.computeClearing(store, unit, documents);
  const offset = computeOffsetTotal(store, unit);
  const carry = computeCarryoverAccepted(store, unit);
  const cash = computeAllocatedCashTotal(store, unit);
  const target = clearing.clearingAmount - offset + carry;
  const difference = target - cash;
  const amountUnconfirmed = unit.kind === SettlementUnitKind.Payable && isPayableWeightUnconfirmed(store, unit);

  unit.documentsTotalExcludingTax = clearing.documentsTaxExcluded;
  unit.adjustmentsTotalExcludingTax = clearing.adjustmentsTaxExcluded;
  unit.taxTotal = clearing.taxAmountTotal;
  unit.clearingAmount = clearing.clearingAmount;
  unit.taxBuckets = clearing.buckets.map((b) =>
    createSettlementUnitTaxBucket({
      taxCategoryId: b.taxCategoryId,
      nameSnapshot: b.nameSnapshot,
      ratePercent: b.ratePercent,
      taxExcluded: b.taxExcluded,
      taxAmount: b.taxAmount,
      taxIncluded: b.taxIncluded,
    }),
  );
  unit.offsetAmount = offset;
  unit.carryoverAmount = carry;
  unit.targetAmount = target;
  unit.allocatedCashTotal = cash;
  unit.difference = difference;
  unit.cashProgress = deriveCashProgress(target, cash, unit.hasBeenFullySettled, amountUnconfirmed);

  if (amountUnconfirmed && cash === 0) unit.hasBeenFullySettled = false;
  else if (unit.cashProgress === CashProgressStatus.Paid) unit.hasBeenFullySettled = true;

  unit.reconciliationStatus = deriveReconciliation(difference, unit.hasBeenFullySettled);

  if (amountUnconfirmed && cash > 0) {
    DeliveryStatusRules.trySystemResetUndelivered(unit);
    if (unit.hasBeenFullySettled) unit.reconciliationStatus = ReconciliationStatus.NeedsSettlement;
  }

  for (const docId of unit.documentIds) syncDocumentFromUnit(store, docId, unit);
}

export const markNeedsSettlementWithoutChangingOffsets = (store: AppDataStore, unit: SettlementUnit): void =>
  recalculateUnit(store, unit);

export const shrinkExcessOffsets = (store: AppDataStore, unit: SettlementUnit): void => recalculateUnit(store, unit);

export const excessOffsetWarningMessage = (kind: SettlementUnitKind): string =>
  kind === SettlementUnitKind.Receivable
    ? "相殺額が未決済の枠（清算＋繰越−入金累計）を超えるため、相殺額を自動で調整します。相殺相手も再計算されます。続行しますか？"
    : "相殺額が未決済の枠（清算＋繰越−出金累計）を超えるため、相殺額を自動で調整します。相殺相手も再計算されます。続行しますか？";

export const recalculateAffected = (
  store: AppDataStore,
  before: SettlementEntry | null,
  after: SettlementEntry | null,
): void => recalculateAffectedByEntry(store, before, after);

export function syncDocumentFromUnit(store: AppDataStore, documentId: string, unit: SettlementUnit): void {
  if (unit.kind === SettlementUnitKind.Payable) {
    const doc = store.findPurchase(documentId);
    if (doc === null) return;
    const cash = toCashStatus(unit.cashProgress);
    if (doc.settlementUnitId === unit.id && doc.payableCashStatus === cash) return;
    doc.settlementUnitId = unit.id;
    doc.payableCashStatus = cash;
    store.upsertPurchase(doc, false, false);
  } else {
    const doc = store.findSales(documentId);
    if (doc === null) return;
    const cash = toCashStatus(unit.cashProgress);
    if (
      doc.settlementUnitId === unit.id &&
      doc.inclusionStatus === InclusionStatus.Included &&
      doc.receivableCashStatus === cash
    )
      return;
    doc.settlementUnitId = unit.id;
    doc.inclusionStatus = InclusionStatus.Included;
    doc.receivableCashStatus = cash;
    store.upsertSales(doc, false, false);
  }
}

export function syncUnassignedDocument(store: AppDataStore, documentId: string, isPurchase: boolean): void {
  if (isPurchase) {
    const doc = store.findPurchase(documentId);
    if (doc === null || doc.kind !== PurchaseKind.Purchase) return;
    if (doc.settlementUnitId !== null) return;
    if (doc.payableCashStatus === CashStatus.Open) return;
    doc.payableCashStatus = CashStatus.Open;
    store.upsertPurchase(doc, false, false);
  } else {
    const doc = store.findSales(documentId);
    if (doc === null) return;
    if (doc.settlementUnitId !== null) return;
    if (doc.inclusionStatus === InclusionStatus.NotIncluded && doc.receivableCashStatus === CashStatus.Open) return;
    doc.inclusionStatus = InclusionStatus.NotIncluded;
    doc.receivableCashStatus = CashStatus.Open;
    store.upsertSales(doc, false, false);
  }
}

export function healInvalidStatuses(store: AppDataStore): void {
  restoreUnlinkedRefundAllocations(store);
  backfillAllocationDates(store);

  for (const sales of store.querySalesUnsettled()) syncUnassignedDocument(store, sales.id, false);
  for (const purchase of store.queryPurchasesUnsettled()) syncUnassignedDocument(store, purchase.id, true);
}

export function recalculateAffectedByEntry(
  store: AppDataStore,
  before: SettlementEntry | null,
  after: SettlementEntry | null,
): void {
  if (after !== null) adoptLegacyCashLink(store, after);

  const unitIds = new Set<string>();
  const collect = (e: SettlementEntry | null): void => {
    if (e === null) return;
    if (e.receivableUnitId !== null) unitIds.add(e.receivableUnitId);
    if (e.payableUnitId !== null) unitIds.add(e.payableUnitId);
    if (e.carryoverFromUnitId !== null) unitIds.add(e.carryoverFromUnitId);
    if (e.carryoverToUnitId !== null) unitIds.add(e.carryoverToUnitId);
    for (const allocation of store.queryAllocationsForEntry(e.id)) {
      if (allocation.receivableUnitId !== null) unitIds.add(allocation.receivableUnitId);
      if (allocation.payableUnitId !== null) unitIds.add(allocation.payableUnitId);
    }
  };

  collect(before);
  collect(after);

  const printAffecting = isPrintAffectingEntry(before) || isPrintAffectingEntry(after);
  for (const id of unitIds) {
    const unit = store.findSettlementUnit(id);
    if (unit !== null) {
      recalculateUnit(store, unit);
      absorbOverpayIfNeeded(store, unit);
      if (printAffecting && !isCarryoverSourceOf(before, id) && !isCarryoverSourceOf(after, id))
        DeliveryStatusRules.tryMarkNeedsRedelivery(unit);
    }
  }
}

const isPrintAffectingEntry = (entry: SettlementEntry | null): boolean =>
  entry !== null && (entry.kind === SettlementEntryKind.Offset || entry.kind === SettlementEntryKind.Carryover);

/** 繰越元は繰り越した時点で再交付が不要（交付済のまま据え置く）。 */
const isCarryoverSourceOf = (entry: SettlementEntry | null, unitId: string): boolean =>
  entry !== null && entry.kind === SettlementEntryKind.Carryover && entry.carryoverFromUnitId === unitId;

export function recalculateAffectedByUnit(
  store: AppDataStore,
  before: SettlementUnit | null,
  after: SettlementUnit,
): void {
  if (before !== null) {
    const kept = new Set(after.documentIds);
    // C# の Except（重複を除き、最初に現れた順）
    for (const id of new Set(before.documentIds)) {
      if (kept.has(id)) continue;
      if (before.kind === SettlementUnitKind.Payable) {
        const doc = store.findPurchase(id);
        if (doc !== null) {
          doc.settlementUnitId = null;
          store.upsertPurchase(doc, false, false);
          syncUnassignedDocument(store, id, true);
        }
      } else {
        const doc = store.findSales(id);
        if (doc !== null) {
          doc.settlementUnitId = null;
          store.upsertSales(doc, false, false);
          syncUnassignedDocument(store, id, false);
        }
      }
    }
  }

  recalculateUnit(store, after);
  absorbOverpayIfNeeded(store, after);
  if (DeliveryStatusRules.printContentChanged(before, after)) DeliveryStatusRules.tryMarkNeedsRedelivery(after);
}

export function autoRevUpForDocumentChange(store: AppDataStore, unitId: string | null): void {
  if (unitId === null) return;
  const unit = store.findSettlementUnit(unitId);
  if (unit === null) return;
  unit.revisionNumber = Math.max(1, unit.revisionNumber) + 1;
  recalculateUnit(store, unit);
  absorbOverpayIfNeeded(store, unit);
  DeliveryStatusRules.tryMarkNeedsRedelivery(unit);
  store.upsertSettlementUnit(unit, false);
}

export function formatUnitNumber(kind: SettlementUnitKind, date: DateOnly, sequence: number): string {
  const prefix = kind === SettlementUnitKind.Receivable ? "INV" : "PAY";
  return `${prefix}-${toYearMonth(date)}-${String(sequence).padStart(3, "0")}`;
}

export const entryTotal = (entry: SettlementEntry): number => entry.amount;

/** 相殺の業務最新額は最新世代。TX 本体の Amount は初回確定額のまま。 */
export function currentOffsetAmount(store: AppDataStore, entry: SettlementEntry): number {
  if (entry.kind !== SettlementEntryKind.Offset) return entry.amount;
  const latest = store.queryOffsetGenerationsForEntry(entry.id).find((g) => g.isLatest) ?? null;
  return latest?.amount ?? entry.amount;
}

export const canCompleteReceivableCash = (unit: SettlementUnit): boolean => unit.kind === SettlementUnitKind.Receivable;

export const findOffsetEntry = (store: AppDataStore, unit: SettlementUnit): SettlementEntry | null =>
  findOffsetEntries(store, unit)[0] ?? null;

export function findOffsetEntries(store: AppDataStore, unit: SettlementUnit): SettlementEntry[] {
  const list: SettlementEntry[] = [];
  for (const entry of store.querySettlementsForUnit(unit.id)) {
    if (entry.kind !== SettlementEntryKind.Offset || entry.isCancelled) continue;
    if (unit.kind === SettlementUnitKind.Receivable && entry.receivableUnitId === unit.id) list.push(entry);
    else if (unit.kind === SettlementUnitKind.Payable && entry.payableUnitId === unit.id) list.push(entry);
  }
  return list;
}

export function applyOffsetSelections(
  store: AppDataStore,
  unit: SettlementUnit,
  selections: readonly OffsetSelection[],
  entryDate: DateOnly,
  partnerId: string,
  memo: string | null,
): void {
  const existing = findOffsetEntries(store, unit);
  const selectedIds = new Set(selections.filter((s) => s.amount > 0).map((s) => s.counterpartUnitId));

  for (const entry of existing) {
    const counterpart = counterpartOf(store, unit, entry);
    if (counterpart === null || !selectedIds.has(counterpart.id)) cancelEntry(store, entry.id);
  }

  for (const selection of selections) {
    if (selection.amount <= 0) continue;
    const counterpart = store.findSettlementUnit(selection.counterpartUnitId);
    if (counterpart === null) continue;

    const kept =
      existing.find((e) => !e.isCancelled && counterpartOf(store, unit, e)?.id === selection.counterpartUnitId) ?? null;
    if (kept !== null) {
      kept.memo = memo;
      kept.entryDate = entryDate;
      if (currentOffsetAmount(store, kept) !== selection.amount) pushOffsetGeneration(store, kept, selection.amount);
      store.upsertSettlement(kept);
      continue;
    }

    const receivableId = unit.kind === SettlementUnitKind.Receivable ? unit.id : selection.counterpartUnitId;
    const payableId = unit.kind === SettlementUnitKind.Payable ? unit.id : selection.counterpartUnitId;
    store.upsertSettlement(
      createSettlementEntry({
        id: store.newId(),
        kind: SettlementEntryKind.Offset,
        entryDate,
        primaryPartnerId: partnerId,
        memo,
        amount: selection.amount,
        receivableUnitId: receivableId,
        payableUnitId: payableId,
      }),
    );
  }
}

export function findCashEntries(store: AppDataStore, unit: SettlementUnit): SettlementEntry[] {
  const kind =
    unit.kind === SettlementUnitKind.Receivable ? SettlementEntryKind.Receipt : SettlementEntryKind.Disbursement;
  const byId = new Map<string, SettlementEntry>();
  for (const allocation of store.queryAllocationsForUnit(unit.id)) {
    if (unit.kind === SettlementUnitKind.Receivable && allocation.receivableUnitId !== unit.id) continue;
    if (unit.kind === SettlementUnitKind.Payable && allocation.payableUnitId !== unit.id) continue;
    const allocated = store.findSettlement(allocation.entryId);
    if (allocated !== null && allocated.kind === kind) byId.set(allocated.id, allocated);
  }

  for (const entry of store.querySettlementsForUnit(unit.id)) {
    if (entry.kind !== kind) continue;
    if (unit.kind === SettlementUnitKind.Receivable && entry.receivableUnitId === unit.id) byId.set(entry.id, entry);
    else if (unit.kind === SettlementUnitKind.Payable && entry.payableUnitId === unit.id) byId.set(entry.id, entry);
  }

  return [...byId.values()].sort(byEntryDateThenId);
}

export function findAllocations(store: AppDataStore, unit: SettlementUnit): SettlementAllocation[] {
  const list: SettlementAllocation[] = [];
  for (const allocation of store.queryAllocationsForUnit(unit.id)) {
    if (unit.kind === SettlementUnitKind.Receivable && allocation.receivableUnitId === unit.id) list.push(allocation);
    else if (unit.kind === SettlementUnitKind.Payable && allocation.payableUnitId === unit.id) list.push(allocation);
  }
  return list;
}

export function findCarryoverEntries(store: AppDataStore, unit: SettlementUnit): SettlementEntry[] {
  const list: SettlementEntry[] = [];
  for (const entry of store.querySettlementsForUnit(unit.id)) {
    if (entry.kind !== SettlementEntryKind.Carryover || entry.isCancelled) continue;
    if (entry.carryoverFromUnitId === unit.id || entry.carryoverToUnitId === unit.id) list.push(entry);
    else if (unit.kind === SettlementUnitKind.Receivable && entry.receivableUnitId === unit.id) list.push(entry);
    else if (unit.kind === SettlementUnitKind.Payable && entry.payableUnitId === unit.id) list.push(entry);
  }
  return list.sort(byEntryDateThenId);
}

export function findCarryoverSources(store: AppDataStore, destination: SettlementUnit): SettlementUnit[] {
  const list: SettlementUnit[] = [];
  for (const unit of store.querySettlementUnitsForPartner(destination.partnerId)) {
    if (!isCarryoverSourceCandidate(store, unit, destination)) continue;
    list.push(unit);
  }
  return list.sort((a, b) => cmp(a.issueDate, b.issueDate) || cmp(a.unitNumber, b.unitNumber));
}

export function isCarryoverSourceCandidate(
  store: AppDataStore,
  source: SettlementUnit,
  destination: SettlementUnit,
): boolean {
  if (source.id === destination.id) return false;
  if (source.kind !== destination.kind) return false;
  if (source.partnerId !== destination.partnerId) return false;
  if (source.issueDate >= destination.issueDate) return false;
  if (hasOutgoingCarryover(store, source.id)) return false;
  if (collectCarryoverAncestors(store, source.id).has(destination.id)) return false;

  recalculateUnit(store, source);
  return source.difference > 0;
}

/** 当該請求／支払から他へ繰り越したか（繰越元かどうか）。 */
export function hasOutgoingCarryover(store: AppDataStore, sourceUnitId: string): boolean {
  for (const entry of store.querySettlementsForUnit(sourceUnitId)) {
    if (entry.kind !== SettlementEntryKind.Carryover || entry.isCancelled) continue;
    if (entry.carryoverFromUnitId === sourceUnitId) return true;
  }
  return false;
}

function collectCarryoverAncestors(store: AppDataStore, unitId: string): Set<string> {
  const seen = new Set<string>();
  const queue: string[] = [unitId];
  while (queue.length > 0) {
    const current = queue.shift()!;
    for (const entry of store.querySettlementsForUnit(current)) {
      if (entry.kind !== SettlementEntryKind.Carryover || entry.isCancelled) continue;
      if (entry.carryoverToUnitId !== current) continue;
      const fromId = entry.carryoverFromUnitId;
      if (fromId === null || seen.has(fromId)) continue;
      seen.add(fromId);
      queue.push(fromId);
    }
  }
  return seen;
}

export const carryoverDifferenceLabel = (kind: SettlementUnitKind): string =>
  kind === SettlementUnitKind.Receivable ? "未入金" : "未出金";

export const carryoverSummaryLabel = (kind: SettlementUnitKind, carry: number): string =>
  carry === 0 ? "" : kind === SettlementUnitKind.Receivable ? "繰越・未入金" : "繰越・未出金";

export function importPendingCarryovers(store: AppDataStore, to: SettlementUnit, entryDate: DateOnly): number {
  let imported = 0;
  for (const source of findCarryoverSources(store, to)) {
    createCarryover(store, source, to, entryDate);
    imported++;
  }

  if (imported > 0) {
    recalculateUnit(store, to);
    DeliveryStatusRules.tryMarkNeedsRedelivery(to);
    store.upsertSettlementUnit(to, false);
  }
  return imported;
}

export function cancelEntry(store: AppDataStore, entryId: string): void {
  const entry = store.findSettlement(entryId);
  if (entry === null || entry.isCancelled) return;
  entry.isCancelled = true;
  entry.cancelledAt ??= store.now;
  store.upsertSettlement(entry);
}

export const canClose = (unit: SettlementUnit): boolean =>
  isCashSettled(unit) && unit.reconciliationStatus === ReconciliationStatus.Normal;

export function tryClose(store: AppDataStore, unit: SettlementUnit): boolean {
  recalculateUnit(store, unit);
  return canClose(unit);
}

export function findOffsetCounterpart(store: AppDataStore, unit: SettlementUnit): SettlementUnit | null {
  const entry = findOffsetEntry(store, unit);
  return entry === null ? null : counterpartOf(store, unit, entry);
}

export function counterpartOf(
  store: AppDataStore,
  unit: SettlementUnit,
  entry: SettlementEntry,
): SettlementUnit | null {
  if (unit.kind === SettlementUnitKind.Receivable && entry.payableUnitId !== null)
    return store.findSettlementUnit(entry.payableUnitId);
  if (unit.kind === SettlementUnitKind.Payable && entry.receivableUnitId !== null)
    return store.findSettlementUnit(entry.receivableUnitId);
  return null;
}

/** 相殺エントリの対向請求／支払をまとめて先読みする（直後の counterpartOf の N+1 を防ぐ）。 */
export function preloadCounterparts(
  store: AppDataStore,
  unit: SettlementUnit,
  entries: Iterable<SettlementEntry>,
): void {
  const ids = new Set<string>();
  for (const entry of entries) {
    if (unit.kind === SettlementUnitKind.Receivable && entry.payableUnitId !== null) ids.add(entry.payableUnitId);
    else if (unit.kind === SettlementUnitKind.Payable && entry.receivableUnitId !== null)
      ids.add(entry.receivableUnitId);
  }
  if (ids.size > 0) store.querySettlementUnitsByIds(ids);
}

export const findOffsetCounterparts = (store: AppDataStore, unit: SettlementUnit): SettlementUnit[] =>
  findOffsetEntries(store, unit)
    .map((e) => counterpartOf(store, unit, e))
    .filter((u): u is SettlementUnit => u !== null);

export function needsStatusResetWarning(store: AppDataStore, unit: SettlementUnit): boolean {
  const settled = isCashSettled(unit);
  if (
    unit.kind === SettlementUnitKind.Receivable &&
    (DeliveryStatusRules.hasBeenDelivered(unit.deliveryStatus) || settled)
  )
    return true;
  if (unit.kind === SettlementUnitKind.Payable && settled) return true;
  if (findCashEntries(store, unit).some((e) => !e.isCancelled)) return true;
  return findOffsetEntries(store, unit).some((e) => !e.isCancelled);
}

export function needsStatusResetWarningForSales(store: AppDataStore, settlementUnitId: string | null): boolean {
  if (settlementUnitId === null) return false;
  const unit = store.findSettlementUnit(settlementUnitId);
  return unit !== null && needsStatusResetWarning(store, unit);
}

export function needsStatusResetWarningForPurchase(store: AppDataStore, settlementUnitId: string | null): boolean {
  if (settlementUnitId === null) return false;
  const unit = store.findSettlementUnit(settlementUnitId);
  return unit !== null && needsStatusResetWarning(store, unit);
}

export const statusResetWarningMessage = (kind: SettlementUnitKind): string =>
  kind === SettlementUnitKind.Receivable
    ? "交付済み、または入金・相殺などの確定処理がある請求を改訂します。相殺額は必要に応じて自動調整され、入金後の差額は要精算になります。続行しますか？"
    : "交付済み、または出金・相殺などの確定処理がある支払を改訂します。相殺額は必要に応じて自動調整され、出金後の差額は要精算になります。続行しますか？";

/** C# の ClearStatusesTriggeredByReceivableChange／…PayableChange（kind 以外は同じ処理） */
function clearStatusesTriggeredByChange(store: AppDataStore, unitId: string, kind: SettlementUnitKind): void {
  const unit = store.findSettlementUnit(unitId);
  if (unit === null || unit.kind !== kind) return;
  recalculateUnit(store, unit);
  absorbOverpayIfNeeded(store, unit);
  store.upsertSettlementUnit(unit, false);
  for (const counterpart of findOffsetCounterparts(store, unit)) {
    counterpart.revisionNumber = Math.max(1, counterpart.revisionNumber) + 1;
    recalculateUnit(store, counterpart);
    absorbOverpayIfNeeded(store, counterpart);
    store.upsertSettlementUnit(counterpart, false);
  }
}

export const clearStatusesTriggeredByReceivableChange = (store: AppDataStore, receivableUnitId: string): void =>
  clearStatusesTriggeredByChange(store, receivableUnitId, SettlementUnitKind.Receivable);

export const clearStatusesTriggeredByPayableChange = (store: AppDataStore, payableUnitId: string): void =>
  clearStatusesTriggeredByChange(store, payableUnitId, SettlementUnitKind.Payable);

export function clearStatusesTriggeredByOffsetRemoval(
  store: AppDataStore,
  receivableUnitId: string | null,
  payableUnitId: string | null,
): void {
  for (const id of [receivableUnitId, payableUnitId]) {
    if (id === null) continue;
    const unit = store.findSettlementUnit(id);
    if (unit !== null) {
      recalculateUnit(store, unit);
      store.upsertSettlementUnit(unit, false);
    }
  }
}

export const clearCounterpartBeforeUnitRemoval = (store: AppDataStore, unit: SettlementUnit): void =>
  voidUnit(store, unit);

export function voidUnit(store: AppDataStore, unit: SettlementUnit): void {
  const counterparts = findOffsetCounterparts(store, unit);
  for (const allocation of findAllocations(store, unit).filter((a) => !a.isCancelled))
    cancelClaimAllocation(store, allocation);

  for (const entry of store.querySettlementsForUnit(unit.id).filter((e) => !e.isCancelled && touchesUnit(e, unit.id))) {
    if (entry.kind === SettlementEntryKind.Receipt || entry.kind === SettlementEntryKind.Disbursement) continue;
    entry.isCancelled = true;
    entry.cancelledAt ??= store.now;
    store.upsertSettlement(entry, false);
  }

  for (const docId of [...unit.documentIds]) {
    if (unit.kind === SettlementUnitKind.Payable) {
      const doc = store.findPurchase(docId);
      if (doc !== null) {
        doc.settlementUnitId = null;
        store.upsertPurchase(doc, false, false);
        syncUnassignedDocument(store, docId, true);
      }
    } else {
      const doc = store.findSales(docId);
      if (doc !== null) {
        doc.settlementUnitId = null;
        store.upsertSales(doc, false, false);
        syncUnassignedDocument(store, docId, false);
      }
    }
  }

  for (const counterpart of counterparts) {
    recalculateUnit(store, counterpart);
    absorbOverpayIfNeeded(store, counterpart);
    store.upsertSettlementUnit(counterpart, false);
  }
}

/** 取引が請求／支払に触れるか（C# では service と store の両方に同じ private がある。store もこれを使う） */
export const touchesUnit = (entry: SettlementEntry, unitId: string): boolean =>
  entry.receivableUnitId === unitId ||
  entry.payableUnitId === unitId ||
  entry.carryoverFromUnitId === unitId ||
  entry.carryoverToUnitId === unitId;

export function createCarryover(
  store: AppDataStore,
  from: SettlementUnit,
  to: SettlementUnit,
  entryDate: DateOnly,
  memo: string | null = null,
): SettlementEntry {
  if (!isCarryoverSourceCandidate(store, from, to)) throw new Error("繰越の条件を満たしていません。");

  recalculateUnit(store, from);
  const amount = from.difference;
  if (amount <= 0) throw new Error("繰越できるのは未入金／未出金（差額が正）だけです。");

  const entry = createSettlementEntry({
    id: store.newId(),
    kind: SettlementEntryKind.Carryover,
    entryDate,
    primaryPartnerId: from.partnerId,
    amount,
    memo,
    carryoverFromUnitId: from.id,
    carryoverToUnitId: to.id,
  });
  if (to.kind === SettlementUnitKind.Receivable) entry.receivableUnitId = to.id;
  else entry.payableUnitId = to.id;

  store.upsertSettlement(entry);
  recalculateUnit(store, from);
  recalculateUnit(store, to);
  const source = store.findSettlementUnit(from.id);
  if (source !== null && source.difference === 0) {
    source.hasBeenFullySettled = true;
    source.cashProgress = CashProgressStatus.Paid;
    source.reconciliationStatus = ReconciliationStatus.Normal;
    store.upsertSettlementUnit(source, false);
  }
  return entry;
}

export const partnerBalanceKindFor = (unitKind: SettlementUnitKind): PartnerBalanceKind =>
  unitKind === SettlementUnitKind.Receivable
    ? PartnerBalanceKind.UnallocatedReceipt
    : PartnerBalanceKind.UnallocatedDisbursement;

export function computePartnerBalance(store: AppDataStore, partnerId: string, kind: PartnerBalanceKind): number {
  const cashKind =
    kind === PartnerBalanceKind.UnallocatedReceipt ? SettlementEntryKind.Receipt : SettlementEntryKind.Disbursement;
  let txTotal = 0;
  let fromEntries = 0;
  const entryIds = new Set<string>();
  for (const entry of store.queryCashEntriesForPartner(partnerId, cashKind)) {
    if (entry.isCancelled || entry.kind !== cashKind || entry.primaryPartnerId !== partnerId) continue;
    txTotal += entry.amount;
    entryIds.add(entry.id);
    if (entry.amount > 0) fromEntries += unallocatedOf(store, entry);
  }

  let allocated = 0;
  for (const entryId of entryIds) {
    for (const allocation of store.queryAllocationsForEntry(entryId)) {
      if (allocation.isCancelled) continue;
      allocated += allocation.amount;
    }
  }

  const signed = txTotal - allocated;
  if (unlinkedRefundAmount(store, partnerId, cashKind) > 0) return signed;
  return fromEntries;
}

export function unallocatedOf(store: AppDataStore, entry: SettlementEntry): number {
  if (entry.isCancelled || entry.amount <= 0) return 0;
  return entry.amount - claimAllocatedOf(store, entry.id) - refundAllocatedOf(store, entry.id);
}

export function absorbOverpayIfNeeded(store: AppDataStore, unit: SettlementUnit): boolean {
  let latest = store.findSettlementUnit(unit.id) ?? unit;
  recalculateUnit(store, latest);
  latest = store.findSettlementUnit(latest.id) ?? latest;
  if (latest.difference >= 0) return false;
  unallocateExcess(store, latest, -latest.difference);
  recalculateUnit(store, store.findSettlementUnit(latest.id) ?? latest);
  return true;
}

export function transferOverpayToPartnerBalance(store: AppDataStore, unit: SettlementUnit): void {
  if (!absorbOverpayIfNeeded(store, unit)) throw new Error("未充当入金／未充当出金にできる過入金／過払がありません。");
}

// ---- 1133〜1543 行: 入出金・預り・返金 ----

export function postCash(
  store: AppDataStore,
  unit: SettlementUnit,
  amount: number,
  entryDate: DateOnly,
  memo: string | null = null,
): SettlementEntry {
  if (amount === 0) throw new Error("金額は0以外を入力してください。");
  if (amount > 0 && unit.kind === SettlementUnitKind.Payable && isPayableWeightUnconfirmed(store, unit)) {
    throw new Error("所属の仕入に清算重量未確定の明細があるため、出金を登録できません。");
  }

  const entry = createSettlementEntry({
    id: store.newId(),
    kind: unit.kind === SettlementUnitKind.Receivable ? SettlementEntryKind.Receipt : SettlementEntryKind.Disbursement,
    entryDate,
    primaryPartnerId: unit.partnerId,
    amount,
    memo,
    createdAt: store.now,
  });
  store.upsertSettlement(entry, false);
  if (amount > 0) {
    recalculateUnit(store, unit);
    const room = Math.max(0, unit.difference);
    const apply = Math.min(amount, room);
    if (apply > 0) addAllocation(store, entry.id, unit, apply, entryDate);
  }

  recalculateUnit(store, unit);
  absorbOverpayIfNeeded(store, unit);
  store.upsertSettlementUnit(store.findSettlementUnit(unit.id) ?? unit, false);
  return entry;
}

export function cancelCashEntry(
  store: AppDataStore,
  entry: SettlementEntry,
  refundFacts: readonly RefundFactChoice[] | null = null,
): void {
  if (entry.kind !== SettlementEntryKind.Receipt && entry.kind !== SettlementEntryKind.Disbursement)
    throw new Error("入金／支払のみ取消できます。");
  if (entry.isCancelled) throw new Error("すでに取消済みです。");

  const unitIds = new Set(allocatedUnitIds(store, entry.id));
  if (entry.receivableUnitId !== null) unitIds.add(entry.receivableUnitId);
  if (entry.payableUnitId !== null) unitIds.add(entry.payableUnitId);

  if (entry.amount > 0) {
    const related = findRelatedRefunds(store, entry);
    const keepRefunds = keptRelatedRefunds(related, refundFacts);
    if (keepRefunds.length > 0)
      throw new Error(
        formatCancelBlockedMessage(
          entry.kind,
          keepRefunds.reduce((sum, r) => sum - r.amount, 0),
        ),
      );

    for (const refund of related) {
      for (const id of allocatedUnitIds(store, refund.id)) unitIds.add(id);
      const current = store.findSettlement(refund.id);
      if (current === null || current.isCancelled) continue;
      cancelCashEntryCore(store, current);
    }
  }

  cancelCashEntryCore(store, entry);
  for (const unitId of unitIds) clearSettledFlagIfNoCash(store, unitId);
}

function clearSettledFlagIfNoCash(store: AppDataStore, unitId: string): void {
  const unit = store.findSettlementUnit(unitId);
  if (unit === null || !unit.hasBeenFullySettled) return;
  if (computeAllocatedCashTotal(store, unit) !== 0) return;

  unit.hasBeenFullySettled = false;
  unit.reconciliationStatus = deriveReconciliation(unit.difference, false);
  store.upsertSettlementUnit(unit, false);
}

function cancelCashEntryCore(store: AppDataStore, entry: SettlementEntry): void {
  const unitIds = allocatedUnitIds(store, entry.id);
  if (entry.receivableUnitId !== null && !unitIds.includes(entry.receivableUnitId))
    unitIds.push(entry.receivableUnitId);
  if (entry.payableUnitId !== null && !unitIds.includes(entry.payableUnitId)) unitIds.push(entry.payableUnitId);

  for (const allocation of store.queryAllocationsForEntry(entry.id).filter((a) => !a.isCancelled))
    cancelClaimAllocation(store, allocation);

  const refunds = new Map<string, SettlementRefundAllocation>();
  for (const a of [
    ...store.queryRefundAllocationsForSource(entry.id),
    ...store.queryRefundAllocationsForRefund(entry.id),
  ])
    if (!a.isCancelled && !refunds.has(a.id)) refunds.set(a.id, a);
  for (const refund of refunds.values()) cancelRefundAllocation(store, refund);

  entry.isCancelled = true;
  entry.cancelledAt ??= store.now;
  store.upsertSettlement(entry, false);

  for (const unitId of unitIds) {
    const unit = store.findSettlementUnit(unitId);
    if (unit === null) continue;
    recalculateUnit(store, unit);
    absorbOverpayIfNeeded(store, unit);
    store.upsertSettlementUnit(unit, false);
  }
}

export function replaceCashEntry(
  store: AppDataStore,
  original: SettlementEntry,
  newAmount: number,
  entryDate: DateOnly,
  memo: string | null = null,
  refundFacts: readonly RefundFactChoice[] | null = null,
): SettlementEntry {
  if (newAmount === 0) throw new Error("金額は0以外を入力してください。");

  const oldClaims = store
    .queryAllocationsForEntry(original.id)
    .filter((a) => !a.isCancelled)
    .sort((a, b) => cmp(allocationDateOf(store, a), allocationDateOf(store, b)) || cmp(a.id, b.id));
  const related = findRelatedRefunds(store, original);
  const keepRefunds = keptRelatedRefunds(related, refundFacts);
  const dropRefunds = related.filter((r) => keepRefunds.every((k) => k.id !== r.id));

  let claimReapply = 0;
  let remainingPreview = newAmount;
  for (const claim of oldClaims) {
    if (remainingPreview <= 0) break;
    const apply = Math.min(claim.amount, remainingPreview);
    claimReapply += apply;
    remainingPreview -= apply;
  }

  const keptRefundTotal = keepRefunds.reduce((sum, r) => sum - r.amount, 0);
  if (newAmount - claimReapply - keptRefundTotal < 0)
    throw new Error(formatShortageMessage(original.kind, newAmount, claimReapply, keptRefundTotal));

  cancelCashEntryCore(store, original);
  for (const refund of dropRefunds) {
    const current = store.findSettlement(refund.id);
    if (current === null || current.isCancelled) continue;
    cancelCashEntryCore(store, current);
  }

  const next = createSettlementEntry({
    id: store.newId(),
    kind: original.kind,
    entryDate,
    primaryPartnerId: original.primaryPartnerId,
    amount: newAmount,
    memo: memo ?? original.memo,
    createdAt: store.now,
    replacesEntryId: original.id,
  });
  store.upsertSettlement(next, false);
  let remaining = newAmount;
  const touchedUnits = new Set<string>();
  for (const claim of oldClaims) {
    if (remaining <= 0) break;
    const unitId = claim.receivableUnitId ?? claim.payableUnitId;
    if (unitId === null) continue;
    const unit = store.findSettlementUnit(unitId);
    if (unit === null) continue;
    recalculateUnit(store, unit);
    const room = Math.max(0, unit.difference);
    const apply = Math.min(Math.min(claim.amount, remaining), room);
    if (apply > 0) {
      let date = allocationDateOf(store, claim);
      if (date < entryDate) date = entryDate;
      addAllocation(store, next.id, unit, apply, date);
      remaining -= apply;
      touchedUnits.add(unit.id);
    }
  }

  for (const refund of keepRefunds) {
    const current = store.findSettlement(refund.id);
    if (current === null || current.isCancelled) continue;
    addRefundAllocation(store, next.id, current.id, -current.amount);
  }

  for (const unitId of touchedUnits) {
    const unit = store.findSettlementUnit(unitId);
    if (unit === null) continue;
    recalculateUnit(store, unit);
    absorbOverpayIfNeeded(store, unit);
    store.upsertSettlementUnit(store.findSettlementUnit(unit.id) ?? unit, false);
  }

  return next;
}

export function applyPartnerBalance(
  store: AppDataStore,
  unit: SettlementUnit,
  amount: number,
  entryDate: DateOnly,
): void {
  if (amount <= 0) throw new Error("充当額は正の金額にしてください。");

  const kind = partnerBalanceKindFor(unit.kind);
  const balance = computePartnerBalance(store, unit.partnerId, kind);
  if (amount > balance) throw new Error("残高を超えて充当できません。");

  recalculateUnit(store, unit);
  const room = Math.max(0, unit.difference);
  let remaining = Math.min(amount, room);
  const cashKind =
    unit.kind === SettlementUnitKind.Receivable ? SettlementEntryKind.Receipt : SettlementEntryKind.Disbursement;
  const entries = store
    .queryCashEntriesForPartner(unit.partnerId, cashKind)
    .filter((e) => !e.isCancelled && e.amount > 0)
    .sort(byEntryDateThenId);
  for (const entry of entries) {
    if (remaining <= 0) break;
    if (entryDate < entry.entryDate) continue;
    const free = unallocatedOf(store, entry);
    if (free <= 0) continue;
    const apply = Math.min(free, remaining);
    addAllocation(store, entry.id, unit, apply, entryDate);
    remaining -= apply;
  }

  if (remaining > 0) throw new Error("充当日は入金日／出金日より前にできません。");

  recalculateUnit(store, unit);
  absorbOverpayIfNeeded(store, unit);
  store.upsertSettlementUnit(store.findSettlementUnit(unit.id) ?? unit, false);
}

export function refundPartnerBalance(
  store: AppDataStore,
  partnerId: string,
  kind: PartnerBalanceKind,
  amount: number,
  entryDate: DateOnly,
  memo: string | null = null,
): void {
  if (amount <= 0) throw new Error("返金／返還額は正の金額にしてください。");

  const balance = computePartnerBalance(store, partnerId, kind);
  if (amount > balance) throw new Error("残高を超えて返金／返還できません。");

  const cashKind =
    kind === PartnerBalanceKind.UnallocatedReceipt ? SettlementEntryKind.Receipt : SettlementEntryKind.Disbursement;
  const links = planRefundLinks(store, partnerId, cashKind, amount, entryDate);
  if (links.remaining > 0) throw new Error("返金日／返還日が原資の入金日／出金日より前です。");

  const refundId = store.newId();
  store.upsertSettlement(
    createSettlementEntry({
      id: refundId,
      kind: cashKind,
      entryDate,
      primaryPartnerId: partnerId,
      amount: -amount,
      memo: memo ?? (kind === PartnerBalanceKind.UnallocatedReceipt ? "未充当入金の返金" : "未充当出金の返還"),
      createdAt: store.now,
    }),
  );
  for (const link of links.parts) addRefundAllocation(store, link.sourceId, refundId, link.amount);
}

/** 返金充当で繋がる未取消の返金／返還。減額修正の確認用。推測しない。黙って消さない。 */
export function findRelatedRefunds(store: AppDataStore, original: SettlementEntry): SettlementEntry[] {
  if (original.kind !== SettlementEntryKind.Receipt && original.kind !== SettlementEntryKind.Disbursement) return [];
  if (original.amount <= 0) return [];

  const refundIds = new Set(
    store
      .queryRefundAllocationsForSource(original.id)
      .filter((a) => !a.isCancelled)
      .map((a) => a.refundEntryId),
  );
  return [...refundIds]
    .map((id) => store.findSettlement(id))
    .filter((e): e is SettlementEntry => e !== null && !e.isCancelled)
    .sort(byEntryDateThenId);
}

/** 減額時の既定は「実際に返した」（残す）。黙って消さない。 */
export const shouldDefaultSelectRelatedRefund = (_refund: SettlementEntry, decrease: number): boolean => decrease > 0;

export function describeCashEntry(store: AppDataStore, entry: SettlementEntry): CashEntryBreakdown {
  const claims: CashEntryClaimLine[] = [];
  const allocations = store
    .queryAllocationsForEntry(entry.id)
    .filter((a) => !a.isCancelled)
    .sort((a, b) => cmp(allocationDateOf(store, a), allocationDateOf(store, b)) || cmp(a.id, b.id));
  for (const allocation of allocations) {
    const unitId = allocation.receivableUnitId ?? allocation.payableUnitId;
    const unit = unitId !== null ? store.findSettlementUnit(unitId) : null;
    claims.push(
      createCashEntryClaimLine({
        unitId: unitId ?? EMPTY_GUID,
        unitNumber: unit?.unitNumber ?? "",
        amount: allocation.amount,
        allocationDate: allocationDateOf(store, allocation),
      }),
    );
  }

  const refunds: CashEntryRefundLine[] = [];
  const links = store
    .queryRefundAllocationsForSource(entry.id)
    .filter((a) => !a.isCancelled)
    .sort((a, b) => cmp(a.id, b.id));
  for (const link of links) {
    const refund = store.findSettlement(link.refundEntryId);
    if (refund === null || refund.isCancelled) continue;
    refunds.push(
      createCashEntryRefundLine({ refundEntryId: refund.id, refundDate: refund.entryDate, amount: link.amount }),
    );
  }

  return createCashEntryBreakdown({
    amount: entry.amount,
    entryDate: entry.entryDate,
    claims,
    refunds,
    unallocated: unallocatedOf(store, entry),
  });
}

/** 入出金の内訳 1 行。label は入金／出金／返金／返還・請求／支払など。表示の整形（桁区切り・日付書式）は画面側 */
export type CashEntryBreakdownRow =
  | { kind: "entry"; label: string; amount: number; date: DateOnly }
  | { kind: "claim"; label: string; unitNumber: string; amount: number; date: DateOnly }
  | { kind: "refund"; label: string; amount: number; date: DateOnly }
  | { kind: "unallocated"; amount: number };

/** 入出金の内訳を行データで返す。充当・返金が無い区分は行が出ない（画面側で「なし」を出す） */
export function cashEntryBreakdownRows(store: AppDataStore, entry: SettlementEntry): CashEntryBreakdownRow[] {
  const receipt = entry.kind === SettlementEntryKind.Receipt;
  const kindLabel = receipt ? (entry.amount < 0 ? "返金" : "入金") : entry.amount < 0 ? "返還" : "出金";
  const claimLabel = receipt ? "請求" : "支払";
  const refundLabel = receipt ? "返金" : "返還";
  const breakdown = describeCashEntry(store, entry);
  return [
    { kind: "entry", label: kindLabel, amount: breakdown.amount, date: breakdown.entryDate },
    ...breakdown.claims.map((c): CashEntryBreakdownRow => ({
      kind: "claim",
      label: claimLabel,
      unitNumber: c.unitNumber,
      amount: c.amount,
      date: c.allocationDate,
    })),
    ...breakdown.refunds.map((r): CashEntryBreakdownRow => ({
      kind: "refund",
      label: refundLabel,
      amount: r.amount,
      date: r.refundDate,
    })),
    { kind: "unallocated", amount: breakdown.unallocated },
  ];
}

// ---- 1544 行〜: 相殺の世代と充当の内部処理 ----

export function ensureOffsetGeneration(store: AppDataStore, entry: SettlementEntry): void {
  if (entry.kind !== SettlementEntryKind.Offset) return;
  if (store.queryOffsetGenerationsForEntry(entry.id).length > 0) return;
  store.upsertOffsetGeneration(
    createSettlementOffsetGeneration({
      id: store.newId(),
      entryId: entry.id,
      generationNumber: 1,
      amount: entry.amount,
      isLatest: true,
    }),
  );
}

export function pushOffsetGeneration(store: AppDataStore, entry: SettlementEntry, nextAmount: number): void {
  ensureOffsetGeneration(store, entry);
  const generations = store.queryOffsetGenerationsForEntry(entry.id);
  for (const old of generations.filter((g) => g.isLatest)) {
    old.isLatest = false;
    store.upsertOffsetGeneration(old);
  }

  const nextNumber = generations.reduce((max, g) => Math.max(max, g.generationNumber), 0) + 1;
  store.upsertOffsetGeneration(
    createSettlementOffsetGeneration({
      id: store.newId(),
      entryId: entry.id,
      generationNumber: nextNumber,
      amount: nextAmount,
      isLatest: true,
    }),
  );
  markNeedsRedeliveryForOffset(store, entry);
}

function markNeedsRedeliveryForOffset(store: AppDataStore, entry: SettlementEntry): void {
  if (entry.receivableUnitId !== null) {
    const recv = store.findSettlementUnit(entry.receivableUnitId);
    if (recv !== null) DeliveryStatusRules.tryMarkNeedsRedelivery(recv);
  }
  if (entry.payableUnitId !== null) {
    const pay = store.findSettlementUnit(entry.payableUnitId);
    if (pay !== null) DeliveryStatusRules.tryMarkNeedsRedelivery(pay);
  }
}

function adoptLegacyCashLink(store: AppDataStore, entry: SettlementEntry): void {
  if (entry.kind !== SettlementEntryKind.Receipt && entry.kind !== SettlementEntryKind.Disbursement) return;
  if (entry.isCancelled || entry.amount <= 0) return;
  if (store.queryAllocationsForEntry(entry.id).length > 0) return;
  const unit =
    entry.receivableUnitId !== null
      ? store.findSettlementUnit(entry.receivableUnitId)
      : entry.payableUnitId !== null
        ? store.findSettlementUnit(entry.payableUnitId)
        : null;
  if (unit === null) return;
  addAllocation(store, entry.id, unit, entry.amount, entry.entryDate);
  entry.receivableUnitId = null;
  entry.payableUnitId = null;
  store.upsertSettlement(entry, false);
}

function addAllocation(
  store: AppDataStore,
  entryId: string,
  unit: SettlementUnit,
  amount: number,
  allocationDate: DateOnly,
): void {
  const entry = store.findSettlement(entryId);
  if (entry === null) throw new Error("入金／出金が見つかりません。");
  if (allocationDate < entry.entryDate) throw new Error("充当日は入金日／出金日より前にできません。");

  store.upsertAllocation(
    createSettlementAllocation({
      id: store.newId(),
      entryId,
      amount,
      allocationDate,
      createdAt: store.now,
      receivableUnitId: unit.kind === SettlementUnitKind.Receivable ? unit.id : null,
      payableUnitId: unit.kind === SettlementUnitKind.Payable ? unit.id : null,
    }),
  );
}

function unallocateExcess(store: AppDataStore, unit: SettlementUnit, excess: number): void {
  let remaining = excess;
  const entryDateOf = (a: SettlementAllocation): DateOnly =>
    store.findSettlement(a.entryId)?.entryDate ?? DEFAULT_DATE_ONLY;
  const ordered = findAllocations(store, unit)
    .filter((a) => !a.isCancelled)
    .sort((a, b) => cmp(entryDateOf(b), entryDateOf(a)) || cmp(b.id, a.id));
  for (const allocation of ordered) {
    if (remaining <= 0) break;
    if (allocation.amount <= remaining) {
      remaining -= allocation.amount;
      cancelClaimAllocation(store, allocation);
      continue;
    }

    const keep = allocation.amount - remaining;
    const date = allocationDateOf(store, allocation);
    cancelClaimAllocation(store, allocation);
    addAllocation(store, allocation.entryId, unit, keep, date);
    remaining = 0;
  }
}

function allocatedUnitIds(store: AppDataStore, entryId: string): string[] {
  const ids: string[] = [];
  for (const allocation of store.queryAllocationsForEntry(entryId)) {
    if (allocation.receivableUnitId !== null && !ids.includes(allocation.receivableUnitId))
      ids.push(allocation.receivableUnitId);
    if (allocation.payableUnitId !== null && !ids.includes(allocation.payableUnitId))
      ids.push(allocation.payableUnitId);
  }
  return ids;
}

function claimAllocatedOf(store: AppDataStore, entryId: string): number {
  let used = 0;
  for (const allocation of store.queryAllocationsForEntry(entryId)) {
    if (allocation.isCancelled) continue;
    used += allocation.amount;
  }
  return used;
}

function refundAllocatedOf(store: AppDataStore, sourceEntryId: string): number {
  let used = 0;
  for (const allocation of store.queryRefundAllocationsForSource(sourceEntryId)) {
    if (allocation.isCancelled) continue;
    used += allocation.amount;
  }
  return used;
}

function unlinkedRefundAmount(store: AppDataStore, partnerId: string, cashKind: SettlementEntryKind): number {
  let unlinked = 0;
  for (const entry of store.queryCashEntriesForPartner(partnerId, cashKind)) {
    if (entry.isCancelled || entry.kind !== cashKind || entry.primaryPartnerId !== partnerId) continue;
    if (entry.amount >= 0) continue;
    let linked = 0;
    for (const allocation of store.queryRefundAllocationsForRefund(entry.id)) {
      if (allocation.isCancelled) continue;
      linked += allocation.amount;
    }
    unlinked += Math.max(0, -entry.amount - linked);
  }
  return unlinked;
}

function addRefundAllocation(store: AppDataStore, sourceEntryId: string, refundEntryId: string, amount: number): void {
  if (amount <= 0) throw new Error("返金充当額は正の金額にしてください。");
  const source = store.findSettlement(sourceEntryId);
  if (source === null) throw new Error("原資の入金／出金が見つかりません。");
  const refund = store.findSettlement(refundEntryId);
  if (refund === null) throw new Error("返金／返還が見つかりません。");
  if (refund.entryDate < source.entryDate) throw new Error("返金日／返還日が原資の入金日／出金日より前です。");

  store.upsertRefundAllocation(
    createSettlementRefundAllocation({
      id: store.newId(),
      sourceEntryId,
      refundEntryId,
      amount,
      createdAt: store.now,
    }),
  );
}

function cancelClaimAllocation(store: AppDataStore, allocation: SettlementAllocation): void {
  allocation.isCancelled = true;
  allocation.cancelledAt ??= store.now;
  store.upsertAllocation(allocation);
}

function cancelRefundAllocation(store: AppDataStore, allocation: SettlementRefundAllocation): void {
  allocation.isCancelled = true;
  allocation.cancelledAt ??= store.now;
  store.upsertRefundAllocation(allocation);
}

function allocationDateOf(store: AppDataStore, allocation: SettlementAllocation): DateOnly {
  if (allocation.allocationDate !== DEFAULT_DATE_ONLY) return allocation.allocationDate;
  return store.findSettlement(allocation.entryId)?.entryDate ?? allocation.allocationDate;
}

type RefundLinkPlan = { parts: { sourceId: string; amount: number }[]; remaining: number };

function planRefundLinks(
  store: AppDataStore,
  partnerId: string,
  cashKind: SettlementEntryKind,
  amount: number,
  refundDate: DateOnly,
): RefundLinkPlan {
  let remaining = amount;
  const parts: { sourceId: string; amount: number }[] = [];
  const sources = store
    .queryCashEntriesForPartner(partnerId, cashKind)
    .filter((e) => !e.isCancelled && e.amount > 0)
    .sort(byEntryDateThenId);
  for (const entry of sources) {
    if (remaining <= 0) break;
    if (refundDate < entry.entryDate) continue;
    const free = unallocatedOf(store, entry);
    if (free <= 0) continue;
    const apply = Math.min(free, remaining);
    parts.push({ sourceId: entry.id, amount: apply });
    remaining -= apply;
  }
  return { parts, remaining };
}

function restoreUnlinkedRefundAllocations(store: AppDataStore): void {
  const refunds = store
    .queryRefundCashEntries()
    .filter((e) => !e.isCancelled)
    .sort(byEntryDateThenId);
  for (const refund of refunds) {
    if (store.queryRefundAllocationsForRefund(refund.id).some((a) => !a.isCancelled)) continue;
    const plan = planRefundLinks(store, refund.primaryPartnerId, refund.kind, -refund.amount, refund.entryDate);
    if (plan.remaining > 0) continue;
    for (const part of plan.parts) addRefundAllocation(store, part.sourceId, refund.id, part.amount);
  }
}

function backfillAllocationDates(store: AppDataStore): void {
  for (const allocation of store.queryAllocationsNeedingDateBackfill()) {
    if (allocation.allocationDate !== DEFAULT_DATE_ONLY) continue;
    const date = store.findSettlement(allocation.entryId)?.entryDate;
    if (date === undefined) continue;
    allocation.allocationDate = date;
    store.upsertAllocation(allocation);
  }
}

const keptRelatedRefunds = (
  related: readonly SettlementEntry[],
  refundFacts: readonly RefundFactChoice[] | null,
): SettlementEntry[] =>
  related.filter(
    (r) =>
      refundFacts === null ||
      refundFacts.every((f) => f.refundEntryId !== r.id) ||
      refundFacts.some((f) => f.refundEntryId === r.id && f.actuallyRefunded),
  );

function formatCancelBlockedMessage(kind: SettlementEntryKind, refundTotal: number): string {
  const cash = kind === SettlementEntryKind.Receipt ? "入金" : "出金";
  const refundLabel = kind === SettlementEntryKind.Receipt ? "返金" : "返還";
  const verb = kind === SettlementEntryKind.Receipt ? "返した" : "戻した";
  return `実際に${verb}${refundLabel}${yenPhrase(refundTotal)}が残っているときは、この${cash}を取り消せません。`;
}

function formatShortageMessage(kind: SettlementEntryKind, newAmount: number, claim: number, refund: number): string {
  const cash = kind === SettlementEntryKind.Receipt ? "入金" : "出金";
  const claimLabel = kind === SettlementEntryKind.Receipt ? "請求" : "支払";
  const refundLabel = kind === SettlementEntryKind.Receipt ? "返金" : "返還";
  const shortfall = claim + refund - newAmount;
  return `${cash}${yenPhrase(newAmount)}では${claimLabel}へ${yenPhrase(claim)}・${refundLabel}${yenPhrase(refund)}と記録されていて${yenPhrase(shortfall)}足りません`;
}

const yenPhrase = (amount: number): string =>
  amount % 10_000 === 0 ? `${n0(Math.trunc(amount / 10_000))}万` : `${n0(amount)}円`;
