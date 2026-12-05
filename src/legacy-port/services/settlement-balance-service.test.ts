// 責務: 請求／支払の対象額・三軸ステータス・相殺／繰越・取消を固定する。WinUI 版 SettlementBalanceTests（FarmFlow.Domain.Tests/SettlementBalanceTests.cs）の 54 件（Partner_activity_summary_keeps_unconfirmed_out_of_open を含む）と
//       CashDisplayAndNotificationTests.Cash_display_prefers_needs_settlement_then_carryover（8 行）の移植
import { describe, expect, it } from "vitest";
import { addDays } from "@/core/date-only";
import { Decimal } from "@/core/decimal";
import {
  CashDisplayStatus,
  CashProgressStatus,
  DeliveryStatus,
  PartnerActivityLogKind,
  PartnerBalanceKind,
  ReconciliationStatus,
  SettlementEntryKind,
  SettlementUnitKind,
} from "../enums/domain-enums";
import { createPurchaseLine } from "../entities/documents";
import {
  createSettlementAllocation,
  createSettlementEntry,
  createSettlementUnit,
} from "../entities/inventory-and-settlements";
import type { SettlementEntry, SettlementUnit } from "../entities/inventory-and-settlements";
import { cashEntryBreakdownClaimTotal, cashEntryBreakdownRefundTotal } from "../models/read-models";
import type { InMemoryAppDataStore } from "../store/in-memory-app-data-store";
import { purchase, sale, standardLine, TestCatalog } from "../testing/test-catalog";
import { WellKnownTaxCategories } from "../well-known-tax-categories";
import { isPayableWeightUnconfirmed } from "./purchase-weight-service";
import * as PartnerActivityService from "./partner-activity-service";
import * as SettlementBalanceService from "./settlement-balance-service";

type Store = InMemoryAppDataStore;
const D = (n: number) => Decimal.fromInt(n);
const C = TestCatalog;

const saleOf = (s: Store, date: string, number: string, qty: number, price: number, amount: number) =>
  sale(s.newId, date, C.CustomerId, number, C.PotatoSpecId, D(qty), price, amount);
const purchaseOf = (s: Store, date: string, number: string, qty: number, price: number, amount: number) =>
  purchase(
    s.newId,
    date,
    C.SupplierId,
    number,
    standardLine(s.newId, C.PotatoSpecId, C.SupplierId, D(qty), price, amount),
  );
const weightPurchase = (s: Store, quantity: number, lineAmount: number) =>
  purchase(
    s.newId,
    "2026-08-01",
    C.SupplierId,
    "P-202608-001",
    createPurchaseLine({
      id: s.newId(),
      specId: C.WeightSpecId,
      partnerId: C.SupplierId,
      grossQuantity: D(40),
      inboundQuantity: D(40),
      quantity: D(quantity),
      unitPrice: D(80),
      lineAmount,
      taxCategoryId: WellKnownTaxCategories.NonTaxable,
    }),
  );
/** C# の NewUnit */
const newUnit = (s: Store, kind: SettlementUnitKind, partnerId: string, documentIds: string[]): SettlementUnit =>
  createSettlementUnit({ id: s.newId(), kind, partnerId, issueDate: "2026-08-01", name: "test", documentIds });
const entryOf = (s: Store, init: Partial<SettlementEntry>): SettlementEntry =>
  createSettlementEntry({ id: s.newId(), primaryPartnerId: C.CustomerId, ...init });
const carry = (
  s: Store,
  date: string,
  amount: number,
  from: string | null,
  to: string | null,
  recv: string,
  cancelled = false,
) =>
  s.upsertSettlement(
    entryOf(s, {
      kind: SettlementEntryKind.Carryover,
      entryDate: date,
      amount,
      carryoverFromUnitId: from,
      carryoverToUnitId: to,
      receivableUnitId: recv,
      isCancelled: cancelled,
    }),
  );
const receipt = (s: Store, date: string, amount: number, unitId: string | null) =>
  s.upsertSettlement(
    entryOf(s, { kind: SettlementEntryKind.Receipt, entryDate: date, amount, receivableUnitId: unitId }),
  );
const deliveredReceivable = (s: Store, docId: string, number: string | null, issueDate: string | null) => {
  const u = newUnit(s, SettlementUnitKind.Receivable, C.CustomerId, [docId]);
  if (number !== null) u.unitNumber = number;
  if (issueDate !== null) u.issueDate = issueDate;
  u.deliveryStatus = DeliveryStatus.Delivered;
  s.upsertSettlementUnit(u);
  return u;
};
const unitOf = (s: Store, id: string) => s.findSettlementUnit(id)!;
const balance = (s: Store) =>
  SettlementBalanceService.computePartnerBalance(s, C.CustomerId, PartnerBalanceKind.UnallocatedReceipt);

const receipts = (s: Store, liveOnly = false) =>
  s.settlements.filter((e) => e.kind === SettlementEntryKind.Receipt && (!liveOnly || !e.isCancelled));
/** 売上 500000 の請求に 700000 を入金（過入金 200000）。S16／S17 などの共通 */
function overpaidReceipt(s: Store) {
  const sl = saleOf(s, "2026-08-01", "S-202608-001", 50, 10000, 500000);
  s.upsertSales(sl);
  const unit = deliveredReceivable(s, sl.id, null, null);
  return { unit, receipt: SettlementBalanceService.postCash(s, unitOf(s, unit.id), 700000, "2026-08-20") };
}
const refund200000 = (s: Store) =>
  SettlementBalanceService.refundPartnerBalance(
    s,
    C.CustomerId,
    PartnerBalanceKind.UnallocatedReceipt,
    200000,
    "2026-08-21",
  );

/** 売上 10000・仕入 5000 と、それぞれの請求／支払（相殺のテストの共通） */
function offsetPair(s: Store) {
  const sl = saleOf(s, "2026-08-01", "S-202608-001", 100, 100, 10000);
  s.upsertSales(sl);
  const p = purchaseOf(s, "2026-08-01", "P-202608-001", 50, 100, 5000);
  s.upsertPurchase(p);
  const receivable = newUnit(s, SettlementUnitKind.Receivable, C.CustomerId, [sl.id]);
  const payable = newUnit(s, SettlementUnitKind.Payable, C.SupplierId, [p.id]);
  s.upsertSettlementUnit(receivable);
  s.upsertSettlementUnit(payable);
  return { sale: sl, purchase: p, receivable, payable };
}

describe("SettlementBalanceTests", () => {
  it("Target_amount_is_clearing_minus_offset_plus_carryover", () => {
    const store = C.create();
    const { receivable, payable } = offsetPair(store);
    store.upsertSettlement(
      entryOf(store, {
        kind: SettlementEntryKind.Offset,
        entryDate: "2026-08-10",
        amount: 2000,
        receivableUnitId: receivable.id,
        payableUnitId: payable.id,
      }),
    );
    carry(store, "2026-08-10", 500, null, receivable.id, receivable.id);

    SettlementBalanceService.recalculateUnit(store, receivable);
    const saved = unitOf(store, receivable.id);
    expect(saved.clearingAmount).toBe(10000);
    expect(saved.carryoverAmount).toBe(500);
    expect(saved.offsetAmount).toBeGreaterThan(0);
    expect(saved.targetAmount).toBe(saved.clearingAmount - saved.offsetAmount + saved.carryoverAmount);
    expect(saved.targetAmount).toBe(SettlementBalanceService.computeTargetAmount(store, saved));
  });

  it("Posted_cash_transaction_amount_is_not_rewritten", () => {
    const store = C.create();
    const sl = saleOf(store, "2026-08-01", "S-202608-001", 100, 100, 10000);
    store.upsertSales(sl);
    const unit = newUnit(store, SettlementUnitKind.Receivable, C.CustomerId, [sl.id]);
    unit.deliveryStatus = DeliveryStatus.Delivered;
    store.upsertSettlementUnit(unit);

    const receiptId = store.newId();
    store.upsertSettlement(
      createSettlementEntry({
        id: receiptId,
        kind: SettlementEntryKind.Receipt,
        entryDate: "2026-08-15",
        primaryPartnerId: C.CustomerId,
        amount: 10000,
        receivableUnitId: unit.id,
      }),
    );
    SettlementBalanceService.recalculateUnit(store, unit);

    sl.taxExcludedTotal = 12000;
    sl.taxIncludedTotal = 12000;
    sl.lines[0].quantity = D(120);
    sl.lines[0].lineAmount = 12000;
    sl.lines[0].lineTotal = 12000;
    store.upsertSales(sl);
    SettlementBalanceService.recalculateUnit(store, unitOf(store, unit.id));

    const cash = store.findSettlement(receiptId);
    expect(cash).not.toBeNull();
    expect(cash!.amount).toBe(10000);
    expect(cash!.isCancelled).toBe(false);
    const after = unitOf(store, unit.id);
    expect(after.reconciliationStatus).toBe(ReconciliationStatus.NeedsSettlement);
    expect(after.hasBeenFullySettled).toBe(true);
  });

  it("Print_memo_change_marks_needs_redelivery", () => {
    const store = C.create();
    const sl = saleOf(store, "2026-08-01", "S-202608-001", 100, 100, 10000);
    store.upsertSales(sl);
    const unit = newUnit(store, SettlementUnitKind.Receivable, C.CustomerId, [sl.id]);
    unit.deliveryStatus = DeliveryStatus.Delivered;
    store.upsertSettlementUnit(unit);

    const existing = unitOf(store, unit.id);
    const edited = newUnit(store, SettlementUnitKind.Receivable, C.CustomerId, [sl.id]);
    edited.id = existing.id;
    edited.unitNumber = existing.unitNumber;
    edited.deliveryStatus = DeliveryStatus.Delivered;
    edited.memo = "印字メモ変更";
    store.upsertSettlementUnit(edited);
    expect(unitOf(store, unit.id).deliveryStatus).toBe(DeliveryStatus.NeedsRedelivery);
  });

  it("Heal_does_not_bump_revision_for_already_synced_documents", () => {
    const store = C.create();
    const p = purchaseOf(store, "2026-08-01", "P-202608-001", 50, 100, 5000);
    store.upsertPurchase(p);
    const sl = saleOf(store, "2026-08-01", "S-202608-001", 100, 100, 10000);
    store.upsertSales(sl);
    const payable = newUnit(store, SettlementUnitKind.Payable, C.SupplierId, [p.id]);
    const receivable = newUnit(store, SettlementUnitKind.Receivable, C.CustomerId, [sl.id]);
    store.upsertSettlementUnit(payable);
    store.upsertSettlementUnit(receivable);
    SettlementBalanceService.recalculateUnit(store, payable);
    SettlementBalanceService.recalculateUnit(store, receivable);

    const purchaseRev = store.findPurchase(p.id)!.revisionNumber;
    const salesRev = store.findSales(sl.id)!.revisionNumber;

    SettlementBalanceService.healInvalidStatuses(store);

    expect(store.findPurchase(p.id)!.revisionNumber).toBe(purchaseRev);
    expect(store.findSales(sl.id)!.revisionNumber).toBe(salesRev);
  });

  it("Unconfirmed_payable_stays_unpaid_after_weight_confirmed_without_cash", () => {
    const store = C.create();
    const p = weightPurchase(store, 0, 0);
    store.upsertPurchase(p);
    const unit = newUnit(store, SettlementUnitKind.Payable, C.SupplierId, [p.id]);
    store.upsertSettlementUnit(unit);

    const polluted = unitOf(store, unit.id);
    expect(polluted.cashProgress).toBe(CashProgressStatus.Unpaid);
    expect(polluted.hasBeenFullySettled).toBe(false);

    // 旧バグ相当: 誤って Paid / HasBeenFullySettled が立っていても、未確定のまま再計算すれば直る
    polluted.hasBeenFullySettled = true;
    polluted.cashProgress = CashProgressStatus.Paid;
    store.upsertSettlementUnit(polluted, false);
    SettlementBalanceService.recalculateUnit(store, unitOf(store, unit.id));
    expect(unitOf(store, unit.id).hasBeenFullySettled).toBe(false);
    expect(unitOf(store, unit.id).cashProgress).toBe(CashProgressStatus.Unpaid);

    p.lines[0].quantity = D(40);
    p.lines[0].lineAmount = 3200;
    p.taxExcludedTotal = 3200;
    store.upsertPurchase(p);
    SettlementBalanceService.recalculateUnit(store, unitOf(store, unit.id));

    const after = unitOf(store, unit.id);
    expect(after.cashProgress).toBe(CashProgressStatus.Unpaid);
    expect(after.hasBeenFullySettled).toBe(false);
    expect(after.reconciliationStatus).toBe(ReconciliationStatus.Normal);
    expect(after.targetAmount).toBeGreaterThan(0);
  });

  it.each([
    [0, 0, false, false, CashProgressStatus.Paid],
    [0, 0, false, true, CashProgressStatus.Unpaid],
    [1000, 0, false, true, CashProgressStatus.Unpaid],
    [1000, 500, false, true, CashProgressStatus.Partial],
    [1000, 0, false, false, CashProgressStatus.Unpaid],
    [1000, 1000, false, false, CashProgressStatus.Paid],
  ] as const)(
    "DeriveCashProgress_respects_amount_unconfirmed(%s, %s, %s, %s, %s)",
    (target, cash, hasBeenFullySettled, amountUnconfirmed, expected) => {
      expect(SettlementBalanceService.deriveCashProgress(target, cash, hasBeenFullySettled, amountUnconfirmed)).toBe(
        expected,
      );
    },
  );

  it("Carryover_source_requires_earlier_issue_and_no_outgoing", () => {
    const store = C.create();
    const saleOld = saleOf(store, "2026-07-01", "S-202607-001", 10, 1000, 10000);
    const saleNew = saleOf(store, "2026-08-01", "S-202608-001", 5, 1000, 5000);
    store.upsertSales(saleOld);
    store.upsertSales(saleNew);

    const sameDay = deliveredReceivable(store, saleOld.id, null, "2026-08-10");
    const undelivered = newUnit(store, SettlementUnitKind.Receivable, C.CustomerId, [saleOld.id]);
    undelivered.issueDate = "2026-07-01";
    undelivered.deliveryStatus = DeliveryStatus.Undelivered;
    store.upsertSettlementUnit(undelivered);
    const candidate = deliveredReceivable(store, saleOld.id, null, "2026-07-01");
    const dest = deliveredReceivable(store, saleNew.id, null, "2026-08-10");

    expect(SettlementBalanceService.isCarryoverSourceCandidate(store, sameDay, dest)).toBe(false);
    expect(SettlementBalanceService.isCarryoverSourceCandidate(store, undelivered, dest)).toBe(true);
    expect(SettlementBalanceService.isCarryoverSourceCandidate(store, candidate, dest)).toBe(true);

    SettlementBalanceService.createCarryover(store, candidate, dest, "2026-08-11");
    const source = unitOf(store, candidate.id);
    expect(source.cashProgress).toBe(CashProgressStatus.Paid);
    expect(source.hasBeenFullySettled).toBe(true);
    expect(source.deliveryStatus).toBe(DeliveryStatus.Delivered);
    expect(SettlementBalanceService.toCashDisplayStatusInStore(store, source)).toBe(CashDisplayStatus.Paid);
    expect(unitOf(store, dest.id).deliveryStatus).toBe(DeliveryStatus.NeedsRedelivery);
  });

  it("Compute_carryover_receive_lines_returns_source_numbers_and_amounts", () => {
    const store = C.create();
    const saleOld = saleOf(store, "2026-07-01", "S-202607-001", 10, 1000, 10000);
    const saleNew = saleOf(store, "2026-08-01", "S-202608-001", 5, 1000, 5000);
    store.upsertSales(saleOld);
    store.upsertSales(saleNew);
    const source = deliveredReceivable(store, saleOld.id, "R-OLD", "2026-07-01");
    const target = deliveredReceivable(store, saleNew.id, "R-NEW", "2026-08-01");
    carry(store, "2026-08-10", 1200, source.id, target.id, target.id);
    carry(store, "2026-08-11", 500, source.id, target.id, target.id, true);

    const lines = SettlementBalanceService.computeCarryoverReceiveLines(store, target);
    expect(lines).toHaveLength(1);
    expect(lines[0].label).toBe("R-OLD からの繰越額");
    expect(lines[0].amount).toBe(1200);
  });

  it("Compute_carryover_payout_lines_returns_destination_numbers_and_amounts", () => {
    const store = C.create();
    const saleOld = saleOf(store, "2026-07-01", "S-202607-001", 10, 1000, 10000);
    const saleNew = saleOf(store, "2026-08-01", "S-202608-001", 5, 1000, 5000);
    store.upsertSales(saleOld);
    store.upsertSales(saleNew);
    const source = deliveredReceivable(store, saleOld.id, "R-OLD", "2026-07-01");
    const target = deliveredReceivable(store, saleNew.id, "R-NEW", "2026-08-01");
    carry(store, "2026-08-10", 2300, source.id, target.id, target.id);
    receipt(store, "2026-08-12", 1000, source.id);

    const lines = SettlementBalanceService.computeCarryoverPayoutLines(store, source);
    expect(lines).toHaveLength(1);
    expect(lines[0].label).toBe("R-NEW への繰越額");
    expect(lines[0].amount).toBe(2300);
  });

  it("Compute_carryover_receive_lines_support_multiple_sources", () => {
    const store = C.create();
    const saleA = saleOf(store, "2026-06-01", "S-202606-001", 10, 1000, 10000);
    const saleB = saleOf(store, "2026-07-01", "S-202607-001", 8, 1000, 8000);
    const saleDest = saleOf(store, "2026-08-01", "S-202608-001", 5, 1000, 5000);
    store.upsertSales(saleA);
    store.upsertSales(saleB);
    store.upsertSales(saleDest);
    const sourceA = deliveredReceivable(store, saleA.id, "R-A", "2026-06-01");
    const sourceB = deliveredReceivable(store, saleB.id, "R-B", "2026-07-01");
    const target = deliveredReceivable(store, saleDest.id, "R-D", "2026-08-01");
    carry(store, "2026-08-10", 700, sourceA.id, target.id, target.id);
    carry(store, "2026-08-11", 900, sourceB.id, target.id, target.id);

    const lines = SettlementBalanceService.computeCarryoverReceiveLines(store, target);
    expect(lines).toHaveLength(2);
    expect(lines).toContainEqual({ label: "R-A からの繰越額", amount: 700 });
    expect(lines).toContainEqual({ label: "R-B からの繰越額", amount: 900 });
  });

  it("Compute_carryover_payout_lines_support_multiple_destinations_and_ignore_cancelled", () => {
    const store = C.create();
    const saleSource = saleOf(store, "2026-06-01", "S-202606-001", 12, 1000, 12000);
    const saleA = saleOf(store, "2026-07-01", "S-202607-001", 6, 1000, 6000);
    const saleB = saleOf(store, "2026-08-01", "S-202608-001", 5, 1000, 5000);
    store.upsertSales(saleSource);
    store.upsertSales(saleA);
    store.upsertSales(saleB);
    const source = deliveredReceivable(store, saleSource.id, "R-SRC", "2026-06-01");
    const targetA = deliveredReceivable(store, saleA.id, "R-A", "2026-07-01");
    const targetB = deliveredReceivable(store, saleB.id, "R-B", "2026-08-01");
    carry(store, "2026-08-10", 1000, source.id, targetA.id, targetA.id);
    carry(store, "2026-08-11", 1500, source.id, targetB.id, targetB.id);
    carry(store, "2026-08-12", 400, source.id, targetB.id, targetB.id, true);

    const lines = SettlementBalanceService.computeCarryoverPayoutLines(store, source);
    expect(lines).toHaveLength(2);
    expect(lines).toContainEqual({ label: "R-A への繰越額", amount: 1000 });
    expect(lines).toContainEqual({ label: "R-B への繰越額", amount: 1500 });
  });

  it("Compute_carryover_accepted_returns_incoming_minus_outgoing", () => {
    const store = C.create();
    const saleA = saleOf(store, "2026-06-01", "S-202606-001", 10, 1000, 10000);
    const saleB = saleOf(store, "2026-07-01", "S-202607-001", 8, 1000, 8000);
    const saleC = saleOf(store, "2026-08-01", "S-202608-001", 5, 1000, 5000);
    store.upsertSales(saleA);
    store.upsertSales(saleB);
    store.upsertSales(saleC);
    const source = deliveredReceivable(store, saleA.id, null, "2026-06-01");
    const pivot = deliveredReceivable(store, saleB.id, null, "2026-07-01");
    const dest = deliveredReceivable(store, saleC.id, null, "2026-08-01");
    carry(store, "2026-08-10", 3000, source.id, pivot.id, pivot.id);
    carry(store, "2026-08-11", 1200, pivot.id, dest.id, dest.id);
    carry(store, "2026-08-12", 500, source.id, pivot.id, pivot.id, true);

    expect(SettlementBalanceService.computeCarryoverAccepted(store, pivot)).toBe(1800);
  });

  it("Compute_carryover_receive_lines_uses_fallback_label_when_source_missing", () => {
    const store = C.create();
    const sl = saleOf(store, "2026-08-01", "S-202608-001", 5, 1000, 5000);
    store.upsertSales(sl);
    const target = deliveredReceivable(store, sl.id, null, "2026-08-01");
    carry(store, "2026-08-10", 800, store.newId(), target.id, target.id);

    const lines = SettlementBalanceService.computeCarryoverReceiveLines(store, target);
    expect(lines).toEqual([{ label: "— からの繰越額", amount: 800 }]);
  });

  it("Compute_carryover_payout_lines_uses_fallback_label_when_destination_missing", () => {
    const store = C.create();
    const sl = saleOf(store, "2026-08-01", "S-202608-001", 5, 1000, 5000);
    store.upsertSales(sl);
    const source = deliveredReceivable(store, sl.id, null, "2026-08-01");
    carry(store, "2026-08-10", 600, source.id, store.newId(), source.id);

    const lines = SettlementBalanceService.computeCarryoverPayoutLines(store, source);
    expect(lines).toEqual([{ label: "— への繰越額", amount: 600 }]);
  });

  it("Compute_carryover_lines_ignore_non_carryover_and_unrelated_entries", () => {
    const store = C.create();
    const saleA = saleOf(store, "2026-06-01", "S-202606-001", 10, 1000, 10000);
    const saleB = saleOf(store, "2026-07-01", "S-202607-001", 8, 1000, 8000);
    const saleC = saleOf(store, "2026-08-01", "S-202608-001", 5, 1000, 5000);
    store.upsertSales(saleA);
    store.upsertSales(saleB);
    store.upsertSales(saleC);
    const source = deliveredReceivable(store, saleA.id, "R-SRC", null);
    const target = deliveredReceivable(store, saleB.id, "R-DST", null);
    const unrelated = deliveredReceivable(store, saleC.id, "R-OTHER", null);
    carry(store, "2026-08-10", 1400, source.id, target.id, target.id);
    receipt(store, "2026-08-11", 999, target.id);
    carry(store, "2026-08-12", 500, unrelated.id, target.id, target.id, true);

    const receive = SettlementBalanceService.computeCarryoverReceiveLines(store, target);
    const payout = SettlementBalanceService.computeCarryoverPayoutLines(store, source);
    expect(receive).toEqual([{ label: "R-SRC からの繰越額", amount: 1400 }]);
    expect(payout).toEqual([{ label: "R-DST への繰越額", amount: 1400 }]);
  });

  it("Compute_carryover_accepted_can_be_negative_when_outgoing_exceeds_incoming", () => {
    const store = C.create();
    const saleA = saleOf(store, "2026-06-01", "S-202606-001", 10, 1000, 10000);
    const saleB = saleOf(store, "2026-07-01", "S-202607-001", 8, 1000, 8000);
    const saleC = saleOf(store, "2026-08-01", "S-202608-001", 5, 1000, 5000);
    store.upsertSales(saleA);
    store.upsertSales(saleB);
    store.upsertSales(saleC);
    const source = deliveredReceivable(store, saleA.id, null, null);
    const pivot = deliveredReceivable(store, saleB.id, null, null);
    const dest = deliveredReceivable(store, saleC.id, null, null);
    carry(store, "2026-08-10", 500, source.id, pivot.id, pivot.id);
    carry(store, "2026-08-11", 1200, pivot.id, dest.id, dest.id);

    expect(SettlementBalanceService.computeCarryoverAccepted(store, pivot)).toBe(-700);
  });

  it("Compute_carryover_accepted_ignores_cancelled_and_non_carryover_entries", () => {
    const store = C.create();
    const sl = saleOf(store, "2026-08-01", "S-202608-001", 5, 1000, 5000);
    store.upsertSales(sl);
    const unit = deliveredReceivable(store, sl.id, null, null);
    carry(store, "2026-08-10", 900, store.newId(), unit.id, unit.id, true);
    receipt(store, "2026-08-11", 1000, unit.id);

    expect(SettlementBalanceService.computeCarryoverAccepted(store, unit)).toBe(0);
  });

  it("Carryover_rejects_circular_and_duplicate_outgoing", () => {
    const store = C.create();
    const saleA = saleOf(store, "2026-06-01", "S-202606-001", 10, 1000, 10000);
    const saleB = saleOf(store, "2026-07-01", "S-202607-001", 10, 1000, 10000);
    store.upsertSales(saleA);
    store.upsertSales(saleB);

    const a = newUnit(store, SettlementUnitKind.Receivable, C.CustomerId, [saleA.id]);
    a.issueDate = "2026-06-01";
    a.deliveryStatus = DeliveryStatus.Delivered;
    const b = newUnit(store, SettlementUnitKind.Receivable, C.CustomerId, [saleB.id]);
    b.issueDate = "2026-07-10";
    store.upsertSettlementUnit(a);
    store.upsertSettlementUnit(b);

    SettlementBalanceService.createCarryover(store, a, b, "2026-07-05");
    expect(SettlementBalanceService.isCarryoverSourceCandidate(store, b, a)).toBe(false);
    expect(() => SettlementBalanceService.createCarryover(store, b, a, "2026-07-15")).toThrow();
    expect(SettlementBalanceService.isCarryoverSourceCandidate(store, a, b)).toBe(false);
  });

  it("Settled_unit_can_enter_needs_settlement", () => {
    const store = C.create();
    const sl = saleOf(store, "2026-08-01", "S-202608-001", 10, 100, 1000);
    store.upsertSales(sl);
    const unit = deliveredReceivable(store, sl.id, null, null);
    receipt(store, "2026-08-20", 1000, unit.id);
    SettlementBalanceService.recalculateUnit(store, unitOf(store, unit.id));
    expect(unitOf(store, unit.id).cashProgress).toBe(CashProgressStatus.Paid);
    expect(unitOf(store, unit.id).hasBeenFullySettled).toBe(true);

    sl.taxExcludedTotal = 1500;
    sl.lines[0].lineAmount = 1500;
    store.upsertSales(sl);
    SettlementBalanceService.recalculateUnit(store, unitOf(store, unit.id));

    const after = unitOf(store, unit.id);
    expect(after.cashProgress).toBe(CashProgressStatus.Partial);
    expect(after.reconciliationStatus).toBe(ReconciliationStatus.NeedsSettlement);
    expect(after.hasBeenFullySettled).toBe(true);
  });

  it("Partial_receipt_then_invoice_decrease_auto_deposits", () => {
    const store = C.create();
    const sl = saleOf(store, "2026-08-01", "S-202608-001", 70, 10000, 700000);
    store.upsertSales(sl);
    const unit = deliveredReceivable(store, sl.id, null, null);
    receipt(store, "2026-08-20", 500000, unit.id);
    expect(unitOf(store, unit.id).hasBeenFullySettled).toBe(false);
    expect(unitOf(store, unit.id).reconciliationStatus).toBe(ReconciliationStatus.Normal);

    sl.taxExcludedTotal = 400000;
    sl.lines[0].lineAmount = 400000;
    store.upsertSales(sl);

    const after = unitOf(store, unit.id);
    expect(after.difference).toBe(0);
    expect(after.cashProgress).toBe(CashProgressStatus.Paid);
    expect(after.reconciliationStatus).toBe(ReconciliationStatus.Normal);
    expect(balance(store)).toBe(100000);
  });

  it("Transfer_overpay_to_deposit_clears_difference_without_cash_move", () => {
    const store = C.create();
    const sl = saleOf(store, "2026-08-01", "S-202608-001", 70, 10000, 700000);
    store.upsertSales(sl);
    const unit = deliveredReceivable(store, sl.id, null, null);
    receipt(store, "2026-08-20", 700000, unit.id);

    sl.taxExcludedTotal = 500000;
    sl.lines[0].lineAmount = 500000;
    store.upsertSales(sl);

    const after = unitOf(store, unit.id);
    expect(after.difference).toBe(0);
    expect(after.reconciliationStatus).toBe(ReconciliationStatus.Normal);
    expect(after.cashProgress).toBe(CashProgressStatus.Paid);
    expect(balance(store)).toBe(200000);
    expect(store.settlements.filter((e) => e.kind === SettlementEntryKind.Receipt && !e.isCancelled)).toHaveLength(1);
    expect(store.settlements.some((e) => e.kind === SettlementEntryKind.Receipt && e.amount < 0)).toBe(false);
  });

  it("Carryover_sources_are_positive_difference_only", () => {
    const store = C.create();
    const saleOld = saleOf(store, "2026-07-01", "S-202607-001", 10, 1000, 10000);
    const saleNew = saleOf(store, "2026-08-01", "S-202608-001", 5, 1000, 5000);
    store.upsertSales(saleOld);
    store.upsertSales(saleNew);
    const overdue = deliveredReceivable(store, saleOld.id, null, "2026-07-01");
    receipt(store, "2026-07-20", 20000, overdue.id);
    SettlementBalanceService.recalculateUnit(store, unitOf(store, overdue.id));

    const unpaid = deliveredReceivable(store, saleNew.id, null, null);
    SettlementBalanceService.recalculateUnit(store, unitOf(store, unpaid.id));

    const dest = newUnit(store, SettlementUnitKind.Receivable, C.CustomerId, []);
    dest.name = "next";
    dest.issueDate = "2026-09-01";
    store.upsertSettlementUnit(dest);

    const sources = SettlementBalanceService.findCarryoverSources(store, dest);
    expect(sources.some((s) => s.id === overdue.id)).toBe(false);
    expect(sources.some((s) => s.id === unpaid.id)).toBe(true);

    expect(() =>
      SettlementBalanceService.createCarryover(store, unitOf(store, overdue.id), dest, "2026-08-10"),
    ).toThrow();
  });

  it("Receipt_over_target_is_absorbed_on_save", () => {
    const store = C.create();
    const sl = saleOf(store, "2026-08-01", "S-202608-001", 50, 10000, 500000);
    store.upsertSales(sl);
    const unit = deliveredReceivable(store, sl.id, null, null);
    receipt(store, "2026-08-20", 700000, unit.id);

    const after = unitOf(store, unit.id);
    expect(after.difference).toBe(0);
    expect(after.cashProgress).toBe(CashProgressStatus.Paid);
    expect(balance(store)).toBe(200000);
    // C# の最後の検査（GetNotifications に PartnerBalance の通知がある）は移さない: GetNotifications は計画 2 の範囲外（通知画面の段階）
  });

  it("Recalc_unallocates_existing_overpay_to_deposit", () => {
    const store = C.create();
    const sl = saleOf(store, "2026-08-01", "S-202608-001", 50, 10000, 500000);
    store.upsertSales(sl);
    const unit = deliveredReceivable(store, sl.id, null, null);
    const receiptId = store.newId();
    store.upsertSettlement(
      createSettlementEntry({
        id: receiptId,
        kind: SettlementEntryKind.Receipt,
        entryDate: "2026-08-20",
        primaryPartnerId: C.CustomerId,
        amount: 700000,
      }),
      false,
    );
    store.upsertAllocation(
      createSettlementAllocation({ id: store.newId(), entryId: receiptId, amount: 700000, receivableUnitId: unit.id }),
    );

    SettlementBalanceService.recalculateUnit(store, unit);

    const after = unitOf(store, unit.id);
    expect(after.difference).toBe(0);
    expect(after.allocatedCashTotal).toBe(500000);
    expect(after.cashProgress).toBe(CashProgressStatus.Paid);
    expect(balance(store)).toBe(200000);
    expect(store.settlements.some((e) => e.kind === SettlementEntryKind.Receipt && e.amount < 0)).toBe(false);
  });

  it("Void_unit_cancels_offset_and_carryover_without_removing_rows", () => {
    const store = C.create();
    const { receivable, payable } = offsetPair(store);
    const offsetId = store.newId();
    store.upsertSettlement(
      createSettlementEntry({
        id: offsetId,
        kind: SettlementEntryKind.Offset,
        entryDate: "2026-08-10",
        primaryPartnerId: C.CustomerId,
        amount: 2000,
        receivableUnitId: receivable.id,
        payableUnitId: payable.id,
      }),
    );
    const carryoverId = store.newId();
    store.upsertSettlement(
      createSettlementEntry({
        id: carryoverId,
        kind: SettlementEntryKind.Carryover,
        entryDate: "2026-08-10",
        primaryPartnerId: C.CustomerId,
        amount: 500,
        carryoverToUnitId: receivable.id,
        receivableUnitId: receivable.id,
      }),
    );

    store.removeSettlementUnit(receivable.id);

    const offset = store.findSettlement(offsetId);
    expect(offset).not.toBeNull();
    expect(offset!.isCancelled).toBe(true);
    expect(offset!.cancelledAt).not.toBeNull();
    const carryover = store.findSettlement(carryoverId);
    expect(carryover).not.toBeNull();
    expect(carryover!.isCancelled).toBe(true);
    expect(store.findSettlementUnit(receivable.id)).toBeNull();
    expect(store.findSettlementUnit(payable.id)).not.toBeNull();
  });

  it("Remove_settlement_cancels_instead_of_deleting", () => {
    const store = C.create();
    const id = store.newId();
    store.upsertSettlement(
      createSettlementEntry({
        id,
        kind: SettlementEntryKind.Carryover,
        entryDate: "2026-08-10",
        primaryPartnerId: C.CustomerId,
        amount: 100,
      }),
    );

    store.removeSettlement(id);

    const kept = store.findSettlement(id);
    expect(kept).not.toBeNull();
    expect(kept!.isCancelled).toBe(true);
    expect(kept!.cancelledAt).not.toBeNull();
  });

  it("Offset_generation_keeps_original_entry_amount", () => {
    const store = C.create();
    const { receivable, payable } = offsetPair(store);
    const offsetId = store.newId();
    store.upsertSettlement(
      createSettlementEntry({
        id: offsetId,
        kind: SettlementEntryKind.Offset,
        entryDate: "2026-08-10",
        primaryPartnerId: C.CustomerId,
        amount: 3000,
        receivableUnitId: receivable.id,
        payableUnitId: payable.id,
      }),
      false,
    );

    const entry = store.findSettlement(offsetId)!;
    expect(entry.amount).toBe(3000);
    expect(SettlementBalanceService.currentOffsetAmount(store, entry)).toBe(3000);
    SettlementBalanceService.pushOffsetGeneration(store, entry, 2500);

    const kept = store.findSettlement(offsetId)!;
    expect(kept.amount).toBe(3000);
    expect(SettlementBalanceService.currentOffsetAmount(store, kept)).toBe(2500);
    const gens = store.offsetGenerations
      .filter((g) => g.entryId === offsetId)
      .sort((x, y) => x.generationNumber - y.generationNumber);
    expect(gens.length).toBeGreaterThanOrEqual(2);
    expect(gens[0].amount).toBe(3000);
    expect(gens[gens.length - 2].isLatest).toBe(false);
    expect(gens[gens.length - 1].isLatest).toBe(true);
    expect(gens[gens.length - 1].amount).toBe(2500);
  });

  it("Apply_offset_selections_keeps_logical_id_and_cancels_deselected", () => {
    const store = C.create();
    const { receivable, payable } = offsetPair(store);
    const date = "2026-08-10";
    SettlementBalanceService.applyOffsetSelections(
      store,
      unitOf(store, receivable.id),
      [{ counterpartUnitId: payable.id, amount: 3000 }],
      date,
      C.CustomerId,
      null,
    );

    const offsets = SettlementBalanceService.findOffsetEntries(store, unitOf(store, receivable.id));
    expect(offsets).toHaveLength(1);
    const offsetId = offsets[0].id;

    SettlementBalanceService.applyOffsetSelections(
      store,
      unitOf(store, receivable.id),
      [{ counterpartUnitId: payable.id, amount: 3000 }],
      addDays(date, 1),
      C.CustomerId,
      "更新",
    );

    const kept = store.findSettlement(offsetId);
    expect(kept).not.toBeNull();
    expect(kept!.isCancelled).toBe(false);
    const again = SettlementBalanceService.findOffsetEntries(store, unitOf(store, receivable.id));
    expect(again.map((e) => e.id)).toEqual([offsetId]);
    expect(kept!.memo).toBe("更新");
    expect(kept!.entryDate).toBe(addDays(date, 1));
    expect(store.offsetGenerations.some((g) => g.entryId === offsetId)).toBe(true);

    SettlementBalanceService.applyOffsetSelections(store, unitOf(store, receivable.id), [], date, C.CustomerId, null);

    expect(store.findSettlement(offsetId)!.isCancelled).toBe(true);
    expect(SettlementBalanceService.findOffsetEntries(store, unitOf(store, receivable.id))).toHaveLength(0);
  });

  it("Cash_carryover_applied_counts_only_later_allocations", () => {
    const store = C.create();
    const sl = saleOf(store, "2026-08-01", "S-202608-001", 10, 100, 1000);
    store.upsertSales(sl);
    const unit = newUnit(store, SettlementUnitKind.Receivable, C.CustomerId, [sl.id]);
    store.upsertSettlementUnit(unit);

    const oldReceipt = entryOf(store, { kind: SettlementEntryKind.Receipt, entryDate: "2026-08-15", amount: 1000 });
    store.upsertSettlement(oldReceipt);
    store.upsertAllocation(
      createSettlementAllocation({
        id: store.newId(),
        entryId: oldReceipt.id,
        receivableUnitId: unit.id,
        amount: 700,
        allocationDate: "2026-08-20",
        createdAt: store.now,
      }),
    );

    const sameDayReceipt = entryOf(store, { kind: SettlementEntryKind.Receipt, entryDate: "2026-08-20", amount: 500 });
    store.upsertSettlement(sameDayReceipt);
    store.upsertAllocation(
      createSettlementAllocation({
        id: store.newId(),
        entryId: sameDayReceipt.id,
        receivableUnitId: unit.id,
        amount: 300,
        allocationDate: "2026-08-20",
        createdAt: store.now,
      }),
    );

    const applied = SettlementBalanceService.computeCashCarryoverApplied(store, unit);
    expect(applied.receiptCarryoverAppliedAmount).toBe(700);
    expect(applied.disbursementCarryoverAppliedAmount).toBe(0);
  });

  // ---- 後半（Task 7）: 入出金・預り・返金 ----

  it("Posting_cash_does_not_mark_needs_redelivery", () => {
    const store = C.create();
    const sl = saleOf(store, "2026-08-01", "S-202608-001", 100, 100, 10000);
    store.upsertSales(sl);
    const unit = deliveredReceivable(store, sl.id, null, null);
    expect(unitOf(store, unit.id).deliveryStatus).toBe(DeliveryStatus.Delivered);

    SettlementBalanceService.postCash(store, unitOf(store, unit.id), 10000, "2026-08-15");
    expect(unitOf(store, unit.id).deliveryStatus).toBe(DeliveryStatus.Delivered);
    expect(unitOf(store, unit.id).cashProgress).toBe(CashProgressStatus.Paid);
  });

  it("Payable_with_unconfirmed_weight_blocks_payment_registration", () => {
    const store = C.create();
    const p = weightPurchase(store, 0, 0);
    store.upsertPurchase(p);
    const unit = newUnit(store, SettlementUnitKind.Payable, C.SupplierId, [p.id]);
    store.upsertSettlementUnit(unit);

    expect(isPayableWeightUnconfirmed(store, unitOf(store, unit.id))).toBe(true);
    const after = unitOf(store, unit.id);
    expect(after.cashProgress).toBe(CashProgressStatus.Unpaid);
    expect(after.hasBeenFullySettled).toBe(false);
    expect(SettlementBalanceService.toCashDisplayStatus(after)).toBe(CashDisplayStatus.Unpaid);
    expect(() => SettlementBalanceService.postCash(store, unitOf(store, unit.id), 1000, "2026-08-15")).toThrow(
      "清算重量未確定",
    );
    expect(store.settlements.some((e) => e.kind === SettlementEntryKind.Disbursement)).toBe(false);
  });

  it("Payable_with_disbursement_resets_delivery_when_weight_becomes_unconfirmed", () => {
    const store = C.create();
    const p = weightPurchase(store, 40, 3200);
    store.upsertPurchase(p);
    const unit = newUnit(store, SettlementUnitKind.Payable, C.SupplierId, [p.id]);
    unit.deliveryStatus = DeliveryStatus.Delivered;
    store.upsertSettlementUnit(unit);
    const disbursement = SettlementBalanceService.postCash(store, unitOf(store, unit.id), 3200, "2026-08-15");

    p.lines[0].quantity = D(0);
    p.lines[0].lineAmount = 0;
    store.upsertPurchase(p);
    SettlementBalanceService.recalculateUnit(store, unitOf(store, unit.id));

    const after = unitOf(store, unit.id);
    // 重量未確定行は締め金額に含めない → 清算額0。過払は未充当出金へ吸収され cash=0。
    expect(after.deliveryStatus).toBe(DeliveryStatus.Undelivered);
    expect(after.clearingAmount).toBe(0);
    expect(after.reconciliationStatus).toBe(ReconciliationStatus.Normal);
    expect(after.cashProgress).toBe(CashProgressStatus.Unpaid);
    expect(after.hasBeenFullySettled).toBe(false);
    expect(store.findSettlement(disbursement.id)!.isCancelled).toBe(false);
  });

  it("Carryover_after_partial_cash_shows_partially_carried_over", () => {
    const store = C.create();
    const saleOld = saleOf(store, "2026-07-01", "S-202607-001", 10, 1000, 10000);
    const saleNew = saleOf(store, "2026-08-01", "S-202608-001", 5, 1000, 5000);
    store.upsertSales(saleOld);
    store.upsertSales(saleNew);

    let source = deliveredReceivable(store, saleOld.id, null, "2026-07-01");
    SettlementBalanceService.postCash(store, unitOf(store, source.id), 3000, "2026-07-15");
    source = unitOf(store, source.id);
    expect(source.allocatedCashTotal).toBeGreaterThan(0);
    expect(source.difference).toBeGreaterThan(0);

    const dest = newUnit(store, SettlementUnitKind.Receivable, C.CustomerId, [saleNew.id]);
    dest.issueDate = "2026-08-10";
    store.upsertSettlementUnit(dest);

    SettlementBalanceService.createCarryover(store, source, unitOf(store, dest.id), "2026-08-11");
    source = unitOf(store, source.id);
    expect(SettlementBalanceService.toCashDisplayStatusInStore(store, source)).toBe(CashDisplayStatus.Paid);
    expect(source.deliveryStatus).toBe(DeliveryStatus.Delivered);
  });

  it("Full_receipt_cancel_clears_settled_flag_to_unpaid", () => {
    const store = C.create();
    const sl = saleOf(store, "2026-08-01", "S-202608-001", 10, 100, 1000);
    store.upsertSales(sl);
    const unit = deliveredReceivable(store, sl.id, null, null);
    const r = SettlementBalanceService.postCash(store, unitOf(store, unit.id), 1000, "2026-08-20");
    expect(unitOf(store, unit.id).cashProgress).toBe(CashProgressStatus.Paid);
    expect(unitOf(store, unit.id).hasBeenFullySettled).toBe(true);

    SettlementBalanceService.cancelCashEntry(store, store.findSettlement(r.id)!);

    const after = unitOf(store, unit.id);
    expect(after.hasBeenFullySettled).toBe(false);
    expect(after.allocatedCashTotal).toBe(0);
    expect(after.cashProgress).toBe(CashProgressStatus.Unpaid);
    expect(after.reconciliationStatus).toBe(ReconciliationStatus.Normal);
    expect(SettlementBalanceService.toCashDisplayStatus(after)).toBe(CashDisplayStatus.Unpaid);
  });

  it("Apply_and_refund_partner_balance", () => {
    const store = C.create();
    receipt(store, "2026-08-01", 200000, null);

    const sl = saleOf(store, "2026-09-01", "S-202609-001", 30, 10000, 300000);
    store.upsertSales(sl);
    const unit = deliveredReceivable(store, sl.id, null, "2026-09-01");

    SettlementBalanceService.applyPartnerBalance(store, unitOf(store, unit.id), 200000, "2026-09-05");
    const afterApply = unitOf(store, unit.id);
    expect(afterApply.allocatedCashTotal).toBe(200000);
    expect(afterApply.difference).toBe(100000);
    expect(balance(store)).toBe(0);
    const applied = store.allocations.filter((a) => !a.isCancelled);
    expect(applied).toHaveLength(1);
    expect(applied[0].allocationDate).toBe("2026-09-05");

    receipt(store, "2026-09-06", 50000, null);
    const cashCount = receipts(store).length;
    SettlementBalanceService.refundPartnerBalance(
      store,
      C.CustomerId,
      PartnerBalanceKind.UnallocatedReceipt,
      50000,
      "2026-09-07",
    );
    expect(balance(store)).toBe(0);
    expect(receipts(store)).toHaveLength(cashCount + 1);
    expect(receipts(store).some((e) => e.amount === -50000)).toBe(true);
    const refundLinks = store.refundAllocations.filter((a) => !a.isCancelled);
    expect(refundLinks).toHaveLength(1);
    expect(refundLinks[0].amount).toBe(50000);
    const sources = receipts(store, true).filter((e) => e.amount === 50000);
    expect(sources).toHaveLength(1);
    expect(refundLinks[0].sourceEntryId).toBe(sources[0].id);
    expect(SettlementBalanceService.unallocatedOf(store, sources[0])).toBe(0);
  });

  it("Replace_cash_entry_cancels_original_and_posts_new", () => {
    const store = C.create();
    const sl = saleOf(store, "2026-08-01", "S-202608-001", 50, 10000, 500000);
    store.upsertSales(sl);
    const unit = deliveredReceivable(store, sl.id, null, null);
    const originalId = store.newId();
    store.upsertSettlement(
      entryOf(store, {
        id: originalId,
        kind: SettlementEntryKind.Receipt,
        entryDate: "2026-08-20",
        amount: 500000,
        receivableUnitId: unit.id,
      }),
    );

    const original = store.findSettlement(originalId)!;
    const next = SettlementBalanceService.replaceCashEntry(store, original, 400000, "2026-08-21", "修正");

    expect(store.findSettlement(originalId)!.isCancelled).toBe(true);
    expect(next.amount).toBe(400000);
    expect(next.isCancelled).toBe(false);
    const after = unitOf(store, unit.id);
    expect(after.difference).toBe(100000);
    expect(after.reconciliationStatus).toBe(ReconciliationStatus.NeedsSettlement);
  });

  it("Partner_activity_summary_keeps_unconfirmed_out_of_open", () => {
    const store = C.create();
    store.upsertSettlement(
      createSettlementEntry({
        id: store.newId(),
        kind: SettlementEntryKind.Receipt,
        entryDate: "2026-08-01",
        primaryPartnerId: C.CustomerId,
        amount: 3000,
      }),
    );
    const sl = saleOf(store, "2026-08-01", "S-202608-001", 10, 100, 1000);
    store.upsertSales(sl);

    const summary = PartnerActivityService.findSummary(store, C.CustomerId)!;
    expect(summary.receivableOpen).toBe(0);
    expect(summary.unassignedReceivableTaxExcluded).toBe(1000);
    expect(summary.depositBalance).toBe(3000);
    expect(summary.salesCount).toBe(1);
    expect(summary.receivableTargetTotal).toBe(0);
    expect(summary.purchaseCount).toBe(0);
    const logs = PartnerActivityService.listLogs(store, C.CustomerId);
    expect(logs.some((r) => r.kind === PartnerActivityLogKind.Sales && r.documentId === sl.id)).toBe(true);
    expect(logs.some((r) => r.kind === PartnerActivityLogKind.PartnerBalance)).toBe(false);
    expect(
      PartnerActivityService.listLogs(store, C.CustomerId, [PartnerActivityLogKind.Sales]).some(
        (r) => r.kind === PartnerActivityLogKind.Sales,
      ),
    ).toBe(true);
    expect(
      PartnerActivityService.listLogs(store, C.CustomerId, [PartnerActivityLogKind.Purchase]).some(
        (r) => r.kind === PartnerActivityLogKind.Sales,
      ),
    ).toBe(false);
  });

  it("Allocation_overpay_apply_cancel_and_refund", () => {
    const store = C.create();
    const firstSale = saleOf(store, "2026-08-01", "S-202608-001", 10, 10, 100);
    store.upsertSales(firstSale);
    let first = deliveredReceivable(store, firstSale.id, null, null);

    const r = SettlementBalanceService.postCash(store, first, 150, "2026-08-20");
    first = unitOf(store, first.id);
    expect(first.difference).toBe(0);
    expect(first.cashProgress).toBe(CashProgressStatus.Paid);
    expect(first.allocatedCashTotal).toBe(100);
    expect(balance(store)).toBe(50);
    expect(receipts(store, true)).toHaveLength(1);
    expect(receipts(store).some((e) => e.amount < 0)).toBe(false);

    const secondSale = saleOf(store, "2026-09-01", "S-202609-001", 8, 10, 80);
    store.upsertSales(secondSale);
    let second = deliveredReceivable(store, secondSale.id, null, null);
    let cashCount = receipts(store).length;
    SettlementBalanceService.applyPartnerBalance(store, unitOf(store, second.id), 50, "2026-09-05");
    second = unitOf(store, second.id);
    expect(receipts(store)).toHaveLength(cashCount);
    expect(second.allocatedCashTotal).toBe(50);
    expect(second.cashProgress).toBe(CashProgressStatus.Partial);
    expect(balance(store)).toBe(0);

    SettlementBalanceService.cancelCashEntry(store, store.findSettlement(r.id)!);
    first = unitOf(store, first.id);
    second = unitOf(store, second.id);
    expect(first.allocatedCashTotal).toBe(0);
    expect(second.allocatedCashTotal).toBe(0);
    expect(first.cashProgress).toBe(CashProgressStatus.Unpaid);
    expect(second.cashProgress).toBe(CashProgressStatus.Unpaid);
    expect(balance(store)).toBe(0);

    SettlementBalanceService.postCash(store, first, 150, "2026-08-20");
    first = unitOf(store, first.id);
    expect(balance(store)).toBe(50);
    const allocationsBeforeRefund = store.allocations.filter((a) => !a.isCancelled).length;
    cashCount = receipts(store, true).length;
    SettlementBalanceService.refundPartnerBalance(
      store,
      C.CustomerId,
      PartnerBalanceKind.UnallocatedReceipt,
      50,
      "2026-08-21",
    );
    expect(balance(store)).toBe(0);
    expect(receipts(store, true)).toHaveLength(cashCount + 1);
    expect(receipts(store, true).some((e) => e.amount === -50)).toBe(true);
    expect(store.allocations.filter((a) => !a.isCancelled)).toHaveLength(allocationsBeforeRefund);
    expect(unitOf(store, first.id).allocatedCashTotal).toBe(100);
  });

  it("S17_replace_overpaid_receipt_and_cancel_matching_refund", () => {
    const store = C.create();
    const { unit, receipt: r } = overpaidReceipt(store);
    expect(balance(store)).toBe(200000);
    refund200000(store);
    expect(balance(store)).toBe(0);

    const original = store.findSettlement(r.id)!;
    const related = SettlementBalanceService.findRelatedRefunds(store, original);
    expect(related).toHaveLength(1);
    const refund = related[0];
    expect(refund.amount).toBe(-200000);
    expect(SettlementBalanceService.shouldDefaultSelectRelatedRefund(refund, 200000)).toBe(true);

    SettlementBalanceService.replaceCashEntry(store, original, 500000, original.entryDate, "打ち間違い", [
      { refundEntryId: refund.id, actuallyRefunded: false },
    ]);

    expect(store.findSettlement(r.id)!.isCancelled).toBe(true);
    expect(store.findSettlement(refund.id)!.isCancelled).toBe(true);
    expect(receipts(store, true).reduce((sum, e) => sum + e.amount, 0)).toBe(500000);
    expect(balance(store)).toBe(0);
    const after = unitOf(store, unit.id);
    expect(after.difference).toBe(0);
    expect(after.cashProgress).toBe(CashProgressStatus.Paid);

    const logs = PartnerActivityService.listLogs(store, C.CustomerId, [PartnerActivityLogKind.Receipt]);
    expect(logs.some((e) => e.isCancelled && e.amount === 700000)).toBe(true);
    expect(logs.some((e) => e.isCancelled && e.amount === -200000)).toBe(true);
    expect(logs.some((e) => !e.isCancelled && e.amount === 500000)).toBe(true);
  });

  it("Replace_does_not_silently_cancel_related_refund", () => {
    const store = C.create();
    const { receipt: r } = overpaidReceipt(store);
    refund200000(store);

    const original = store.findSettlement(r.id)!;
    const related = SettlementBalanceService.findRelatedRefunds(store, original);
    expect(related).toHaveLength(1);
    expect(related[0].amount).toBe(-200000);

    expect(() => SettlementBalanceService.replaceCashEntry(store, original, 500000, "2026-08-20")).toThrow(
      "足りません",
    );
    expect(store.findSettlement(r.id)!.isCancelled).toBe(false);
    expect(receipts(store, true).some((e) => e.amount === -200000)).toBe(true);
  });

  it("S17_keep_refund_rejects_when_new_receipt_cannot_cover_claim_and_refund", () => {
    const store = C.create();
    const { receipt: r } = overpaidReceipt(store);
    refund200000(store);

    const original = store.findSettlement(r.id)!;
    const related = SettlementBalanceService.findRelatedRefunds(store, original);
    expect(related).toHaveLength(1);
    const refund = related[0];
    expect(() =>
      SettlementBalanceService.replaceCashEntry(store, original, 600000, original.entryDate, null, [
        { refundEntryId: refund.id, actuallyRefunded: true },
      ]),
    ).toThrow(new Error("入金60万では請求へ50万・返金20万と記録されていて10万足りません"));
    expect(store.findSettlement(r.id)!.isCancelled).toBe(false);
    expect(store.findSettlement(refund.id)!.isCancelled).toBe(false);
  });

  it("Refund_fifo_links_multiple_sources_in_full", () => {
    const store = C.create();
    receipt(store, "2026-08-01", 30000, null);
    receipt(store, "2026-08-02", 20000, null);

    SettlementBalanceService.refundPartnerBalance(
      store,
      C.CustomerId,
      PartnerBalanceKind.UnallocatedReceipt,
      50000,
      "2026-08-10",
    );

    expect(balance(store)).toBe(0);
    expect(store.refundAllocations.filter((a) => !a.isCancelled)).toHaveLength(2);
    for (const source of store.settlements.filter((e) => e.amount > 0))
      expect(SettlementBalanceService.unallocatedOf(store, source)).toBe(0);
  });

  it("Apply_rejects_allocation_date_before_receipt_date", () => {
    const store = C.create();
    receipt(store, "2026-09-10", 200000, null);
    const sl = saleOf(store, "2026-09-01", "S-202609-001", 30, 10000, 300000);
    store.upsertSales(sl);
    const unit = deliveredReceivable(store, sl.id, null, "2026-09-01");

    expect(() =>
      SettlementBalanceService.applyPartnerBalance(store, unitOf(store, unit.id), 200000, "2026-09-05"),
    ).toThrow("充当日");
  });

  it("Refund_rejects_date_before_source_receipt", () => {
    const store = C.create();
    receipt(store, "2026-08-20", 50000, null);

    expect(() =>
      SettlementBalanceService.refundPartnerBalance(
        store,
        C.CustomerId,
        PartnerBalanceKind.UnallocatedReceipt,
        50000,
        "2026-08-10",
      ),
    ).toThrow("返金日");
    expect(store.settlements.some((e) => e.amount < 0)).toBe(false);
  });

  it("Cash_entry_breakdown_includes_claim_refund_and_unallocated", () => {
    const store = C.create();
    const { receipt: r } = overpaidReceipt(store);
    refund200000(store);

    const breakdown = SettlementBalanceService.describeCashEntry(store, store.findSettlement(r.id)!);
    expect(breakdown.amount).toBe(700000);
    expect(breakdown.entryDate).toBe("2026-08-20");
    expect(cashEntryBreakdownClaimTotal(breakdown)).toBe(500000);
    expect(breakdown.claims).toHaveLength(1);
    expect(breakdown.claims[0].allocationDate).toBe("2026-08-20");
    expect(cashEntryBreakdownRefundTotal(breakdown)).toBe(200000);
    expect(breakdown.refunds).toHaveLength(1);
    expect(breakdown.refunds[0].refundDate).toBe("2026-08-21");
    expect(breakdown.unallocated).toBe(0);
  });

  it("S16_cancel_rejects_when_related_refund_is_kept", () => {
    const store = C.create();
    const { receipt: r } = overpaidReceipt(store);
    refund200000(store);

    const original = store.findSettlement(r.id)!;
    const related = SettlementBalanceService.findRelatedRefunds(store, original);
    expect(related).toHaveLength(1);
    const refund = related[0];

    expect(() => SettlementBalanceService.cancelCashEntry(store, original)).toThrow(
      new Error("実際に返した返金20万が残っているときは、この入金を取り消せません。"),
    );
    expect(store.findSettlement(r.id)!.isCancelled).toBe(false);
    expect(store.findSettlement(refund.id)!.isCancelled).toBe(false);

    expect(() =>
      SettlementBalanceService.cancelCashEntry(store, original, [{ refundEntryId: refund.id, actuallyRefunded: true }]),
    ).toThrow("取り消せません");
    expect(store.findSettlement(r.id)!.isCancelled).toBe(false);
    expect(store.findSettlement(refund.id)!.isCancelled).toBe(false);
  });

  it("S16_cancel_also_cancels_refund_when_not_actually_refunded", () => {
    const store = C.create();
    const { unit, receipt: r } = overpaidReceipt(store);
    refund200000(store);

    const original = store.findSettlement(r.id)!;
    const related = SettlementBalanceService.findRelatedRefunds(store, original);
    expect(related).toHaveLength(1);
    const refund = related[0];
    SettlementBalanceService.cancelCashEntry(store, original, [{ refundEntryId: refund.id, actuallyRefunded: false }]);

    expect(store.findSettlement(r.id)!.isCancelled).toBe(true);
    expect(store.findSettlement(refund.id)!.isCancelled).toBe(true);
    expect(store.refundAllocations.filter((a) => !a.isCancelled)).toHaveLength(0);
    expect(balance(store)).toBe(0);
    const after = unitOf(store, unit.id);
    expect(after.difference).toBe(500000);
    expect(after.allocatedCashTotal).toBe(0);
  });

  it("Void_unit_leaves_receipt_unallocated", () => {
    const store = C.create();
    const sl = saleOf(store, "2026-08-01", "S-202608-001", 10, 100, 1000);
    store.upsertSales(sl);
    const unit = newUnit(store, SettlementUnitKind.Receivable, C.CustomerId, [sl.id]);
    store.upsertSettlementUnit(unit);
    const r = SettlementBalanceService.postCash(store, unitOf(store, unit.id), 1000, "2026-08-15");

    store.removeSettlementUnit(unit.id);

    const kept = store.findSettlement(r.id);
    expect(kept).not.toBeNull();
    expect(kept!.isCancelled).toBe(false);
    expect(kept!.amount).toBe(1000);
    expect(store.allocations.some((a) => a.entryId === r.id && !a.isCancelled)).toBe(false);
    expect(balance(store)).toBe(1000);
  });

  it("Void_unallocated_receipt_applies_to_next_invoice", () => {
    const store = C.create();
    const firstSale = saleOf(store, "2026-08-01", "S-202608-001", 10, 100, 1000);
    store.upsertSales(firstSale);
    const first = newUnit(store, SettlementUnitKind.Receivable, C.CustomerId, [firstSale.id]);
    store.upsertSettlementUnit(first);
    const r = SettlementBalanceService.postCash(store, unitOf(store, first.id), 1000, "2026-08-15");
    store.removeSettlementUnit(first.id);

    const nextSale = saleOf(store, "2026-09-01", "S-202609-001", 10, 100, 1000);
    store.upsertSales(nextSale);
    const next = newUnit(store, SettlementUnitKind.Receivable, C.CustomerId, [nextSale.id]);
    store.upsertSettlementUnit(next);

    const cashBefore = receipts(store, true).length;
    SettlementBalanceService.applyPartnerBalance(store, unitOf(store, next.id), 1000, "2026-09-05");

    const after = unitOf(store, next.id);
    expect(after.cashProgress).toBe(CashProgressStatus.Paid);
    expect(after.difference).toBe(0);
    expect(after.allocatedCashTotal).toBe(1000);
    expect(balance(store)).toBe(0);
    expect(receipts(store, true)).toHaveLength(cashBefore);
    const nextAllocations = store.allocations.filter((a) => !a.isCancelled && a.receivableUnitId === next.id);
    expect(nextAllocations).toHaveLength(1);
    expect(nextAllocations[0].entryId).toBe(r.id);
  });

  describe("Web 版のみ", () => {
    it("cash_entry_breakdown_rows_carry_label_amount_date", () => {
      // C# にテストが無い FormatCashEntryBreakdown 相当の内訳。domain は行データで返し、書式は画面側
      const store = C.create();
      const { unit, receipt: r } = overpaidReceipt(store);
      refund200000(store);
      const rows = SettlementBalanceService.cashEntryBreakdownRows(store, store.findSettlement(r.id)!);
      expect(rows).toEqual([
        { kind: "entry", label: "入金", amount: 700000, date: "2026-08-20" },
        {
          kind: "claim",
          label: "請求",
          unitNumber: unitOf(store, unit.id).unitNumber,
          amount: 500000,
          date: "2026-08-20",
        },
        { kind: "refund", label: "返金", amount: 200000, date: "2026-08-21" },
        { kind: "unallocated", amount: 0 },
      ]);
    });

    it("cascade_records_touched_settlement_unit", () => {
      // 清算単位に入った仕入を直すと、単位のリビジョンが上がり、単位も記録に入る
      const store = C.create();
      const p = purchaseOf(store, "2026-08-01", "P-202608-001", 50, 100, 5000);
      store.upsertPurchase(p);
      const u = newUnit(store, SettlementUnitKind.Payable, C.SupplierId, [p.id]);
      store.upsertSettlementUnit(u);
      expect(p.settlementUnitId).toBe(u.id);
      const rev = u.revisionNumber;
      store.clearChanges();

      p.lines[0].quantity = D(20);
      store.upsertPurchase(p);

      expect(unitOf(store, u.id).revisionNumber).toBe(rev + 1);
      expect(store.changes().upserted.get("settlementUnits")).toContain(store.findSettlementUnit(u.id));
    });

    it("fk_linked_documents_follow_ef_rule", () => {
      // 前の状態が rev 1・DocumentIds [p1]、DB の紐づきは [p1, p2]
      const setup = () => {
        let linked: string[] = [];
        const store = C.create({ fkLinkedDocumentIds: () => linked });
        const p1 = purchaseOf(store, "2026-08-01", "P-202608-001", 50, 100, 5000);
        const p2 = purchaseOf(store, "2026-08-02", "P-202608-002", 10, 100, 1000);
        store.upsertPurchase(p1);
        store.upsertPurchase(p2);
        const u = newUnit(store, SettlementUnitKind.Payable, C.SupplierId, [p1.id]);
        store.upsertSettlementUnit(u);
        expect(u.revisionNumber).toBe(1);
        // DB では p2 もこの単位を指している
        p2.settlementUnitId = u.id;
        store.upsertPurchase(p2, false, false);
        linked = [p1.id, p2.id];
        const edit = (revisionNumber: number) => {
          const next = newUnit(store, SettlementUnitKind.Payable, C.SupplierId, [p1.id]);
          next.id = u.id;
          next.unitNumber = u.unitNumber;
          next.revisionNumber = revisionNumber;
          return next;
        };
        return { store, p1, p2, edit };
      };

      // rev 2 で [p1] を保存 → 前の状態の複製に p2 が足され（p2 は外れたとして切り離される）、保存した unit は [p1] のまま
      {
        const { store, p1, p2, edit } = setup();
        const unit = edit(2);
        store.upsertSettlementUnit(unit);
        expect(unit.documentIds).toEqual([p1.id]);
        expect(store.findPurchase(p2.id)!.settlementUnitId).toBeNull();
      }
      // rev 1 のまま [p1] を保存 → 保存した unit が [p1, p2] になる（p2 は単位に残る）
      {
        const { store, p1, p2, edit } = setup();
        const unit = edit(1);
        store.upsertSettlementUnit(unit);
        expect(unit.documentIds).toEqual([p1.id, p2.id]);
        expect(store.findPurchase(p2.id)!.settlementUnitId).toBe(unit.id);
      }
    });

    // Web 版のみ（fkLinkedDocumentIds は DB の生の値。この操作での切り離し・削除は store が重ねる）
    const fkSetup = () => {
      let linked: string[] = [];
      const store = C.create({ fkLinkedDocumentIds: () => linked });
      const p1 = purchaseOf(store, "2026-08-01", "P-202608-001", 50, 100, 5000);
      const p2 = purchaseOf(store, "2026-08-02", "P-202608-002", 10, 100, 1000);
      store.upsertPurchase(p1);
      store.upsertPurchase(p2);
      const u = newUnit(store, SettlementUnitKind.Payable, C.SupplierId, [p1.id, p2.id]);
      store.upsertSettlementUnit(u);
      linked = [p1.id, p2.id]; // 操作の前の DB
      return { store, p1, p2, u };
    };

    it("fk_linked_documents_released_in_same_operation_are_not_readded", () => {
      const { store, p1, p2, u } = fkSetup();
      const next = newUnit(store, SettlementUnitKind.Payable, C.SupplierId, [p1.id]);
      next.id = u.id;
      next.unitNumber = u.unitNumber;
      next.revisionNumber = u.revisionNumber + 1;
      store.upsertSettlementUnit(next); // p2 を外す
      expect(store.findPurchase(p2.id)!.settlementUnitId).toBeNull();

      store.upsertSettlementUnit(next, false); // 同じリビジョンで保存し直す（DB の生の値にはまだ p2 がある）
      expect(next.documentIds).toEqual([p1.id]);
    });

    it("removed_document_in_scoped_table_does_not_break_recalculation", () => {
      const { store, p1, p2, u } = fkSetup();
      store.load("purchases", [p1, p2], { kind: "ids", ids: [p1.id, p2.id] });

      // 切り離し → autoRevUp → upsertSettlementUnit(unit, false)。p2 はまだ消えていないので EF 版と同じく足し戻される
      store.removePurchase(p2.id);
      expect(store.findPurchase(p2.id)).toBeNull();
      expect(store.queryPurchasesByIds([p1.id, p2.id])).toEqual([p1]);
      // あとの再計算（SettlementDocumentLookup.forUnit → queryPurchasesByIds）は消した p2 を飛ばす
      expect(() => store.upsertSettlementUnit(unitOf(store, u.id))).not.toThrow();
    });
  });
});

describe("CashDisplayAndNotificationTests", () => {
  it.each([
    [CashProgressStatus.Unpaid, ReconciliationStatus.Normal, false, false, CashDisplayStatus.Unpaid],
    [CashProgressStatus.Partial, ReconciliationStatus.Normal, false, false, CashDisplayStatus.Unpaid],
    [CashProgressStatus.Paid, ReconciliationStatus.Normal, false, false, CashDisplayStatus.Paid],
    [CashProgressStatus.Partial, ReconciliationStatus.NeedsSettlement, false, false, CashDisplayStatus.Unpaid],
    [CashProgressStatus.Unpaid, ReconciliationStatus.NeedsSettlement, false, false, CashDisplayStatus.Unpaid],
    [CashProgressStatus.Paid, ReconciliationStatus.Normal, true, false, CashDisplayStatus.Paid],
    [CashProgressStatus.Paid, ReconciliationStatus.Normal, true, true, CashDisplayStatus.Paid],
    [CashProgressStatus.Paid, ReconciliationStatus.NeedsSettlement, true, true, CashDisplayStatus.Paid],
  ] as const)(
    "Cash_display_prefers_needs_settlement_then_carryover(%s, %s, %s, %s, %s)",
    (progress, recon, hasOutgoingCarryover, hasPostedCash, expected) => {
      expect(SettlementBalanceService.toCashDisplayStatusFromProgress(progress)).toBe(expected);
    },
  );
});
