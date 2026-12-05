// 責務: 取引先一覧の集計とログの並び・文言を固定する。WinUI 版 PartnerActivityServiceTests（FarmFlow.Domain.Tests/PartnerActivityServiceTests.cs）12 件の移植
import { describe, expect, it } from "vitest";
import { Decimal } from "@/core/decimal";
import { createPurchaseLine } from "../entities/documents";
import { createSettlementUnit } from "../entities/inventory-and-settlements";
import type { SettlementUnit } from "../entities/inventory-and-settlements";
import {
  DeliveryStatus,
  PartnerActivityLogKind,
  PartnerBalanceKind,
  SettlementUnitKind,
  UnitPriceTaxMode,
} from "../enums/domain-enums";
import type { InMemoryAppDataStore } from "../store/in-memory-app-data-store";
import { purchase, sale, standardLine, TestCatalog } from "../testing/test-catalog";
import { WellKnownTaxCategories } from "../well-known-tax-categories";
import * as DocumentTotalsDisplay from "./document-totals-display";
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
const unitOf = (s: Store, init: Partial<SettlementUnit>) => {
  const unit = createSettlementUnit({ id: s.newId(), name: "test", ...init });
  s.upsertSettlementUnit(unit);
  return unit;
};

describe("PartnerActivityServiceTests", () => {
  it("Same_day_logs_put_disbursement_above_payable_above_purchase", () => {
    const store = C.create();
    const date = "2026-08-20";
    const p = purchaseOf(store, date, "P-202608-001", 10, 100, 1000);
    store.upsertPurchase(p);
    const unit = unitOf(store, {
      kind: SettlementUnitKind.Payable,
      partnerId: C.SupplierId,
      issueDate: date,
      unitNumber: "PAY-202608-001",
      documentIds: [p.id],
    });
    SettlementBalanceService.postCash(store, store.findSettlementUnit(unit.id)!, 1000, date);

    const kinds = PartnerActivityService.listLogs(store, C.SupplierId).map((r) => r.kind);
    expect(kinds).toEqual([
      PartnerActivityLogKind.Disbursement,
      PartnerActivityLogKind.Payable,
      PartnerActivityLogKind.Purchase,
    ]);
  });

  it("Same_day_logs_put_receipt_above_receivable_above_sales", () => {
    const store = C.create();
    const date = "2026-08-20";
    const sl = saleOf(store, date, "S-202608-001", 10, 100, 1000);
    store.upsertSales(sl);
    const unit = unitOf(store, {
      kind: SettlementUnitKind.Receivable,
      partnerId: C.CustomerId,
      issueDate: date,
      unitNumber: "INV-202608-001",
      documentIds: [sl.id],
      deliveryStatus: DeliveryStatus.Delivered,
    });
    SettlementBalanceService.postCash(store, store.findSettlementUnit(unit.id)!, 1000, date);

    const kinds = PartnerActivityService.listLogs(store, C.CustomerId).map((r) => r.kind);
    expect(kinds).toEqual([
      PartnerActivityLogKind.Receipt,
      PartnerActivityLogKind.Receivable,
      PartnerActivityLogKind.Sales,
    ]);
  });

  it("Cancelled_cash_stays_in_logs_with_cancelled_mark", () => {
    const store = C.create();
    const sl = saleOf(store, "2026-08-01", "S-202608-001", 10, 100, 1000);
    store.upsertSales(sl);
    const unit = unitOf(store, {
      kind: SettlementUnitKind.Receivable,
      partnerId: C.CustomerId,
      issueDate: "2026-08-20",
      documentIds: [sl.id],
      deliveryStatus: DeliveryStatus.Delivered,
    });
    const receipt = SettlementBalanceService.postCash(store, store.findSettlementUnit(unit.id)!, 1000, "2026-08-20");
    SettlementBalanceService.cancelCashEntry(store, store.findSettlement(receipt.id)!);

    const logs = PartnerActivityService.listLogs(store, C.CustomerId).filter(
      (r) => r.kind === PartnerActivityLogKind.Receipt,
    );
    expect(logs).toHaveLength(1);
    expect(logs[0].isCancelled).toBe(true);
    expect(logs[0].canEditCash).toBe(false);
    expect(logs[0].title).toContain("取消済");
    const summary = PartnerActivityService.findSummary(store, C.CustomerId)!;
    expect(summary.receivableTargetTotal).toBeGreaterThan(0);
    expect(summary.receivableOpen).toBe(summary.receivableTargetTotal);
  });

  it("Billed_remaining_is_open_and_unconfirmed_is_zero", () => {
    const store = C.create();
    const sl = saleOf(store, "2026-08-01", "S-202608-001", 10, 100, 1000);
    store.upsertSales(sl);
    unitOf(store, {
      kind: SettlementUnitKind.Receivable,
      partnerId: C.CustomerId,
      issueDate: "2026-08-20",
      documentIds: [sl.id],
      deliveryStatus: DeliveryStatus.Delivered,
    });

    const summary = PartnerActivityService.findSummary(store, C.CustomerId)!;
    expect(summary.receivableOpen).toBeGreaterThan(0);
    expect(summary.receivableOpen).toBe(summary.receivableTargetTotal);
    expect(summary.unassignedReceivableTaxExcluded).toBe(0);
  });

  it("ListSummaries_matches_query_scan_on_in_memory", () => {
    const store = C.create();
    store.upsertSales(saleOf(store, "2026-08-01", "S-202608-001", 10, 100, 1000));

    const viaPort = PartnerActivityService.listSummaries(store);
    const viaScan = PartnerActivityService.computeSummariesFromQueries(store);
    const listed = viaPort.filter((s) => s.partnerId === C.CustomerId);
    const scanned = viaScan.filter((s) => s.partnerId === C.CustomerId);
    expect(listed).toHaveLength(1);
    expect(scanned).toHaveLength(1);
    expect(listed[0].receivableOpen).toBe(scanned[0].receivableOpen);
    expect(listed[0].unassignedReceivableTaxExcluded).toBe(scanned[0].unassignedReceivableTaxExcluded);
    expect(listed[0].depositBalance).toBe(scanned[0].depositBalance);
    expect(listed[0].salesCount).toBe(scanned[0].salesCount);
    expect(listed[0].receivableTargetTotal).toBe(scanned[0].receivableTargetTotal);
    expect(listed[0].payableTargetTotal).toBe(scanned[0].payableTargetTotal);
  });

  it("Payable_target_total_is_issued_amount_not_unassigned_or_open", () => {
    const store = C.create();
    const billed = purchaseOf(store, "2026-08-01", "P-202608-001", 10, 100, 1000);
    store.upsertPurchase(billed);
    store.upsertPurchase(purchaseOf(store, "2026-08-02", "P-202608-002", 5, 100, 500));
    const unit = unitOf(store, {
      kind: SettlementUnitKind.Payable,
      partnerId: C.SupplierId,
      issueDate: "2026-08-20",
      documentIds: [billed.id],
    });
    SettlementBalanceService.postCash(store, store.findSettlementUnit(unit.id)!, 400, "2026-08-21");

    const summary = PartnerActivityService.findSummary(store, C.SupplierId)!;
    const after = store.findSettlementUnit(unit.id)!;
    expect(summary.payableTargetTotal).toBe(after.targetAmount);
    expect(summary.payableOpen).toBe(Math.max(0, after.targetAmount - after.allocatedCashTotal));
    expect(summary.unassignedPayableTaxExcluded).toBe(500);
    expect(summary.unassignedPayableTaxIncluded).toBe(0);
    expect(summary.payableOpen).toBeLessThan(summary.payableTargetTotal);
    expect(summary.payableTargetTotal).not.toBe(summary.unassignedPayableTaxExcluded);
  });

  it("Unassigned_totals_keep_inclusive_separate", () => {
    const store = C.create();
    const p = purchaseOf(store, "2026-08-02", "P-202608-010", 1, 800, 800);
    p.lines[0].unitPriceTaxMode = UnitPriceTaxMode.Inclusive;
    p.taxExcludedTotal = 0;
    p.taxIncludedTotal = 800;
    store.upsertPurchase(p);
    const sl = saleOf(store, "2026-08-02", "S-202608-010", 1, 1200, 1200);
    sl.lines[0].unitPriceTaxMode = UnitPriceTaxMode.Inclusive;
    sl.taxExcludedTotal = 0;
    sl.taxIncludedTotal = 1200;
    store.upsertSales(sl);

    const pay = PartnerActivityService.findSummary(store, C.SupplierId)!;
    const rec = PartnerActivityService.findSummary(store, C.CustomerId)!;
    expect(pay.unassignedPayableTaxExcluded).toBe(0);
    expect(pay.unassignedPayableTaxIncluded).toBe(800);
    expect(rec.unassignedReceivableTaxExcluded).toBe(0);
    expect(rec.unassignedReceivableTaxIncluded).toBe(1200);
  });

  it("Supplier_logs_include_issue_from_sales_source_partner", () => {
    const store = C.create();
    const sl = saleOf(store, "2026-08-01", "S-202608-001", 10, 100, 1000);
    store.upsertSales(sl);

    const supplierLogs = PartnerActivityService.listLogs(store, C.SupplierId);
    const issues = supplierLogs.filter((r) => r.kind === PartnerActivityLogKind.Issue);
    expect(issues).toHaveLength(1);
    const issue = issues[0];
    expect(issue.documentId).toBe(sl.id);
    expect(issue.number).toBe("S-202608-001");
    expect(issue.amount).toBe(0);
    expect(issue.amountText).toBe("—");
    expect(issue.detailText).toContain("10");
    expect(issue.title).toBe("出庫");
    expect(issue.detailText).toContain("得意先B");
    const customerLogs = PartnerActivityService.listLogs(store, C.CustomerId);
    expect(customerLogs.some((r) => r.kind === PartnerActivityLogKind.Issue)).toBe(false);
    expect(customerLogs.some((r) => r.kind === PartnerActivityLogKind.Sales && r.documentId === sl.id)).toBe(true);
  });

  it("Refund_log_title_says_refund_not_receipt", () => {
    const store = C.create();
    const sl = saleOf(store, "2026-08-01", "S-202608-001", 10, 100, 1000);
    store.upsertSales(sl);
    const unit = unitOf(store, {
      kind: SettlementUnitKind.Receivable,
      partnerId: C.CustomerId,
      issueDate: "2026-08-20",
      documentIds: [sl.id],
      deliveryStatus: DeliveryStatus.Delivered,
    });
    SettlementBalanceService.postCash(store, store.findSettlementUnit(unit.id)!, 1500, "2026-08-20");
    SettlementBalanceService.refundPartnerBalance(
      store,
      C.CustomerId,
      PartnerBalanceKind.UnallocatedReceipt,
      500,
      "2026-08-21",
    );

    const logs = PartnerActivityService.listLogs(store, C.CustomerId).filter(
      (r) => r.kind === PartnerActivityLogKind.Receipt,
    );
    expect(logs.some((r) => r.amount === 1500 && r.title === "入金")).toBe(true);
    expect(logs.some((r) => r.amount === -500 && r.title === "返金")).toBe(true);
  });

  it("Purchase_log_has_delivery_date_and_detail", () => {
    const store = C.create();
    const p = purchaseOf(store, "2026-08-01", "P-202608-001", 10, 100, 1000);
    p.deliveryDate = "2026-08-03";
    store.upsertPurchase(p);

    const logs = PartnerActivityService.listLogs(store, C.SupplierId).filter(
      (r) => r.kind === PartnerActivityLogKind.Purchase,
    );
    expect(logs).toHaveLength(1);
    expect(logs[0].deliveryDate).toBe("2026-08-03");
    expect((logs[0].detailText ?? "").trim()).not.toBe("");
    expect(logs[0].amountText).toBe("外税 1,000 円");
  });

  it("Purchase_and_sales_logs_split_exclusive_and_inclusive_amounts", () => {
    const store = C.create();
    const inclusivePurchase = purchaseOf(store, "2026-08-02", "P-202608-010", 1, 800, 800);
    inclusivePurchase.lines[0].unitPriceTaxMode = UnitPriceTaxMode.Inclusive;
    inclusivePurchase.taxExcludedTotal = 0;
    inclusivePurchase.taxIncludedTotal = 800;
    store.upsertPurchase(inclusivePurchase);

    const exclusiveLine = standardLine(store.newId, C.PotatoSpecId, C.SupplierId, D(1), 500, 500);
    const inclusiveLine = standardLine(store.newId, C.PotatoSpecId, C.SupplierId, D(1), 300, 300);
    inclusiveLine.unitPriceTaxMode = UnitPriceTaxMode.Inclusive;
    const mixed = purchase(store.newId, "2026-08-03", C.SupplierId, "P-202608-011", exclusiveLine, inclusiveLine);
    store.upsertPurchase(mixed);

    const sl = saleOf(store, "2026-08-02", "S-202608-010", 1, 1200, 1200);
    sl.lines[0].unitPriceTaxMode = UnitPriceTaxMode.Inclusive;
    sl.taxExcludedTotal = 0;
    sl.taxIncludedTotal = 1200;
    store.upsertSales(sl);

    const purchaseLogs = PartnerActivityService.listLogs(store, C.SupplierId).filter(
      (r) => r.kind === PartnerActivityLogKind.Purchase,
    );
    const inclusiveLog = purchaseLogs.filter((r) => r.documentId === inclusivePurchase.id);
    expect(inclusiveLog).toHaveLength(1);
    expect(inclusiveLog[0].amount).toBe(0);
    expect(inclusiveLog[0].amountText).toBe(DocumentTotalsDisplay.format(0, 800));

    const mixedLog = purchaseLogs.filter((r) => r.documentId === mixed.id);
    expect(mixedLog).toHaveLength(1);
    expect(mixedLog[0].amountText).toBe(DocumentTotalsDisplay.format(500, 300));

    const saleLogs = PartnerActivityService.listLogs(store, C.CustomerId).filter(
      (r) => r.kind === PartnerActivityLogKind.Sales,
    );
    expect(saleLogs).toHaveLength(1);
    expect(saleLogs[0].amount).toBe(0);
    expect(saleLogs[0].amountText).toBe(DocumentTotalsDisplay.format(0, 1200));
  });

  it("Unconfirmed_weight_purchase_log_amount_is_pending", () => {
    const store = C.create();
    const line = standardLine(store.newId, C.WeightSpecId, C.SupplierId, D(0), 100, 0);
    store.upsertPurchase(purchase(store.newId, "2026-08-04", C.SupplierId, "P-202608-020", line));

    const logs = PartnerActivityService.listLogs(store, C.SupplierId).filter(
      (r) => r.kind === PartnerActivityLogKind.Purchase,
    );
    expect(logs).toHaveLength(1);
    expect(logs[0].amountText).toBe("未確定");
  });
});

describe("Web 版のみ（PartnerActivityService）", () => {
  it("sum は全体の行に足し上げ、listLogs は区分・期間で絞る", () => {
    const store = C.create();
    store.upsertSales(saleOf(store, "2026-08-01", "S-202608-001", 10, 100, 1000));
    store.upsertPurchase(purchaseOf(store, "2026-08-05", "P-202608-001", 10, 100, 1000));
    const all = PartnerActivityService.sumAll(store);
    expect(all.partnerName).toBe("全体");
    expect(all.salesCount).toBe(1);
    expect(all.purchaseCount).toBe(1);
    expect(all.unassignedReceivableTaxExcluded).toBe(1000);

    expect(PartnerActivityService.listLogs(store, C.SupplierId, PartnerActivityLogKind.Purchase)).toHaveLength(1);
    expect(
      PartnerActivityService.listLogs(store, C.SupplierId, [PartnerActivityLogKind.Purchase], "2026-08-06"),
    ).toHaveLength(0);
    expect(PartnerActivityService.listLogs(store, C.SupplierId, null, null, "2026-08-04").map((r) => r.kind)).toEqual([
      PartnerActivityLogKind.Issue,
    ]);
  });

  it("aggregates の partnerActivitySummaries があればそちらを使う", () => {
    const store = C.create({ aggregates: { partnerActivitySummaries: () => [] } });
    store.upsertSales(saleOf(store, "2026-08-01", "S-202608-001", 10, 100, 1000));
    expect(PartnerActivityService.listSummaries(store)).toEqual([]);
  });

  // createPurchaseLine を使う（未使用 import を避けるため重量規格の行も 1 本通す）
  it("重量規格で清算重量が 0 の仕入は支払総額に入らない", () => {
    const store = C.create();
    const p = purchase(
      store.newId,
      "2026-08-01",
      C.SupplierId,
      "P-202608-001",
      createPurchaseLine({
        id: store.newId(),
        specId: C.WeightSpecId,
        partnerId: C.SupplierId,
        grossQuantity: D(40),
        inboundQuantity: D(40),
        quantity: D(0),
        unitPrice: D(80),
        lineAmount: 0,
        taxCategoryId: WellKnownTaxCategories.NonTaxable,
      }),
    );
    store.upsertPurchase(p);
    unitOf(store, {
      kind: SettlementUnitKind.Payable,
      partnerId: C.SupplierId,
      issueDate: "2026-08-01",
      documentIds: [p.id],
    });
    const summary = PartnerActivityService.findSummary(store, C.SupplierId)!;
    expect(summary.payableTargetTotal).toBe(0);
  });
});
