// 責務: ホームの仕入／支払・販売／請求カードの集計を固定する。WinUI 版 DashboardCashServiceTests（FarmFlow.Domain.Tests/DashboardCashServiceTests.cs）5 件の移植
import { describe, expect, it } from "vitest";
import { Decimal } from "@/core/decimal";
import { createPurchaseLine } from "../entities/documents";
import { createSettlementUnit } from "../entities/inventory-and-settlements";
import { DeliveryStatus, PurchaseKind, SettlementUnitKind, UnitPriceTaxMode } from "../enums/domain-enums";
import { purchase, sale, standardLine, TestCatalog } from "../testing/test-catalog";
import { WellKnownTaxCategories } from "../well-known-tax-categories";
import * as DashboardCashService from "./dashboard-cash-service";
import * as SettlementBalanceService from "./settlement-balance-service";

const D = (n: number) => Decimal.fromInt(n);
const C = TestCatalog;

describe("DashboardCashServiceTests", () => {
  it("Unincluded_purchase_is_not_in_unpaid_and_harvest_is_excluded", () => {
    const store = C.create();
    const date = "2026-08-20";
    store.upsertPurchase(
      purchase(
        store.newId,
        date,
        C.SupplierId,
        "P-202608-001",
        standardLine(store.newId, C.PotatoSpecId, C.SupplierId, D(10), 100, 1000),
      ),
    );
    const harvest = purchase(
      store.newId,
      date,
      C.SupplierId,
      "H-202608-001",
      standardLine(store.newId, C.PotatoSpecId, C.SupplierId, D(5), 0, 0),
    );
    harvest.kind = PurchaseKind.Harvest;
    store.upsertPurchase(harvest);

    const cash = DashboardCashService.build(store);

    expect(cash.unincludedPayableTotal).toBe(1000);
    expect(cash.unincludedPayableTaxIncluded).toBe(0);
    expect(cash.unpaidPayableTotal).toBe(0);
    expect(cash.unincludedPurchases).toHaveLength(1);
    expect(cash.unincludedPurchases[0].documentNumber).toBe("P-202608-001");
    expect(cash.unpaidPayables).toHaveLength(0);
  });

  it("Unpaid_settlement_lists_target_amount_and_remain_total", () => {
    const store = C.create();
    const date = "2026-08-20";
    const p = purchase(
      store.newId,
      date,
      C.SupplierId,
      "P-202608-001",
      standardLine(store.newId, C.PotatoSpecId, C.SupplierId, D(10), 100, 1000),
    );
    store.upsertPurchase(p);
    store.upsertSettlementUnit(
      createSettlementUnit({
        id: store.newId(),
        kind: SettlementUnitKind.Payable,
        partnerId: C.SupplierId,
        issueDate: date,
        name: "8月分支払",
        unitNumber: "PAY-202608-001",
        documentIds: [p.id],
      }),
    );

    const cash = DashboardCashService.build(store);

    expect(cash.unpaidPayables).toHaveLength(1);
    const row = cash.unpaidPayables[0];
    expect(cash.unincludedPayableTotal).toBe(0);
    expect(cash.unpaidPayableTotal).toBeGreaterThan(0);
    expect(row.unitNumber).toBe("PAY-202608-001");
    expect(row.name).toBe("8月分支払");
    expect(row.targetAmount).toBe(cash.unpaidPayableTotal);
    expect(row.remainAmount).toBe(cash.unpaidPayableTotal);
  });

  it("Unconfirmed_payable_appears_in_list_but_not_in_amount_total", () => {
    const store = C.create();
    const date = "2026-08-20";
    const unconfirmed = purchase(
      store.newId,
      date,
      C.SupplierId,
      "P-202608-001",
      createPurchaseLine({
        id: store.newId(),
        specId: C.WeightSpecId,
        partnerId: C.SupplierId,
        grossQuantity: Decimal.parse("40"),
        inboundQuantity: Decimal.parse("40"),
        quantity: Decimal.parse("0"),
        unitPrice: D(80),
        lineAmount: 0,
        taxCategoryId: WellKnownTaxCategories.NonTaxable,
      }),
    );
    store.upsertPurchase(unconfirmed);
    const confirmed = purchase(
      store.newId,
      date,
      C.SupplierId,
      "P-202608-002",
      standardLine(store.newId, C.PotatoSpecId, C.SupplierId, D(10), 100, 1000),
    );
    store.upsertPurchase(confirmed);

    store.upsertSettlementUnit(
      createSettlementUnit({
        id: store.newId(),
        kind: SettlementUnitKind.Payable,
        partnerId: C.SupplierId,
        issueDate: date,
        name: "未確定支払",
        unitNumber: "PAY-202608-001",
        documentIds: [unconfirmed.id],
      }),
    );
    store.upsertSettlementUnit(
      createSettlementUnit({
        id: store.newId(),
        kind: SettlementUnitKind.Payable,
        partnerId: C.SupplierId,
        issueDate: date,
        name: "確定支払",
        unitNumber: "PAY-202608-002",
        documentIds: [confirmed.id],
      }),
    );

    const cash = DashboardCashService.build(store);

    expect(cash.unpaidPayables).toHaveLength(2);
    expect(cash.unpaidPayableUnconfirmedCount).toBe(1);
    expect(cash.unpaidPayables.some((r) => r.amountUnconfirmed && r.unitNumber === "PAY-202608-001")).toBe(true);
    const confirmedRows = cash.unpaidPayables.filter((r) => !r.amountUnconfirmed);
    expect(confirmedRows).toHaveLength(1);
    expect(confirmedRows[0].unitNumber).toBe("PAY-202608-002");
    expect(cash.unpaidPayableTotal).toBe(confirmedRows[0].remainAmount);
  });

  it("Unapplied_receipt_appears_on_customer_card", () => {
    const store = C.create();
    const date = "2026-08-20";
    const sl = sale(store.newId, date, C.CustomerId, "S-202608-001", C.PotatoSpecId, D(10), 100, 1000);
    store.upsertSales(sl);
    const unit = createSettlementUnit({
      id: store.newId(),
      kind: SettlementUnitKind.Receivable,
      partnerId: C.CustomerId,
      issueDate: date,
      name: "test",
      unitNumber: "INV-202608-001",
      documentIds: [sl.id],
      deliveryStatus: DeliveryStatus.Delivered,
    });
    store.upsertSettlementUnit(unit);
    SettlementBalanceService.postCash(store, store.findSettlementUnit(unit.id)!, 1500, date);

    const cash = DashboardCashService.build(store);

    expect(cash.unappliedReceivables).toHaveLength(1);
    const row = cash.unappliedReceivables[0];
    expect(cash.unpaidReceivableTotal).toBe(0);
    expect(row.partnerId).toBe(C.CustomerId);
    expect(cash.unappliedReceivableTotal).toBe(500);
    expect(row.amount).toBe(500);
  });

  it("Unincluded_totals_keep_inclusive_separate", () => {
    const store = C.create();
    const date = "2026-08-20";
    const p = purchase(
      store.newId,
      date,
      C.SupplierId,
      "P-202608-010",
      standardLine(store.newId, C.PotatoSpecId, C.SupplierId, D(1), 800, 800),
    );
    p.lines[0].unitPriceTaxMode = UnitPriceTaxMode.Inclusive;
    p.taxExcludedTotal = 0;
    p.taxIncludedTotal = 800;
    store.upsertPurchase(p);
    const sl = sale(store.newId, date, C.CustomerId, "S-202608-010", C.PotatoSpecId, D(1), 1200, 1200);
    sl.lines[0].unitPriceTaxMode = UnitPriceTaxMode.Inclusive;
    sl.taxExcludedTotal = 0;
    sl.taxIncludedTotal = 1200;
    store.upsertSales(sl);

    const cash = DashboardCashService.build(store);

    expect(cash.unincludedPayableTotal).toBe(0);
    expect(cash.unincludedPayableTaxIncluded).toBe(800);
    expect(cash.unincludedReceivableTotal).toBe(0);
    expect(cash.unincludedReceivableTaxIncluded).toBe(1200);
  });
});
