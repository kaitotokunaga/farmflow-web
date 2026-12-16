// 責務: 請求／支払の対象額・三軸ステータス・相殺／繰越・取消を固定する。WinUI 版 SettlementBalanceTests（FarmFlow.Domain.Tests/SettlementBalanceTests.cs）の移植。
//       入出金の状態・超過外しの 6 件と CashDisplayAndNotificationTests の 8 行は 2026-12-15 に features/settlements/rules へ移して消した（台帳）
import { describe, expect, it } from "vitest";
import { Decimal } from "@/core/decimal";
import {
  CashDisplayStatus,
  CashProgressStatus,
  DeliveryStatus,
  SettlementEntryKind,
  SettlementUnitKind,
} from "../enums/domain-enums";
import { createSettlementEntry, createSettlementUnit } from "../entities/inventory-and-settlements";
import type { SettlementEntry, SettlementUnit } from "../entities/inventory-and-settlements";
import type { InMemoryAppDataStore } from "../store/in-memory-app-data-store";
import { purchase, sale, standardLine, TestCatalog } from "../testing/test-catalog";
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
/** C# の NewUnit */
const newUnit = (s: Store, kind: SettlementUnitKind, partnerId: string, documentIds: string[]): SettlementUnit =>
  createSettlementUnit({ id: s.newId(), kind, partnerId, issueDate: "2026-08-01", name: "test", documentIds });
const entryOf = (s: Store, init: Partial<SettlementEntry>): SettlementEntry =>
  createSettlementEntry({ id: s.newId(), primaryPartnerId: C.CustomerId, ...init });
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

  // ---- 後半（Task 7）: 入出金・預り・返金 ----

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

  describe("Web 版のみ", () => {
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
