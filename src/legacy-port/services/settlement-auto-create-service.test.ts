// 責務: 期間指定の請求／支払の自動作成を固定する。WinUI 版 SettlementAutoCreateTests（FarmFlow.Domain.Tests/SettlementAutoCreateTests.cs）の 11 件の移植
// 注: C# の DateTime.Today は store.today（TestCatalog.create の既定 2026-08-01）に置き換えた。
import { describe, expect, it } from "vitest";
import { Decimal } from "@/core/decimal";
import { createPartner } from "../entities/masters";
import { PurchaseKind, SettlementUnitKind } from "../enums/domain-enums";
import { InMemoryAppDataStore } from "../store/in-memory-app-data-store";
import { purchase, sale, standardLine, TestCatalog } from "../testing/test-catalog";
import * as SettlementAutoCreateService from "./settlement-auto-create-service";

const D = (n: number) => Decimal.fromInt(n);
const C = TestCatalog;
const FROM = "2026-08-01";
const TO = "2026-08-31";

type Store = InMemoryAppDataStore;
const saleOf = (s: Store, date: string, customerId: string, number: string) =>
  sale(s.newId, date, customerId, number, C.PotatoSpecId, D(1), 150, 150);
const purchaseOf = (
  s: Store,
  date: string,
  partnerId: string,
  number: string,
  specId: string = C.PotatoSpecId,
  amount = 100,
) => purchase(s.newId, date, partnerId, number, standardLine(s.newId, specId, partnerId, D(1), amount, amount));

describe("SettlementAutoCreateTests", () => {
  it("Auto_create_groups_unassigned_sales_by_customer_in_period", () => {
    const store = TestCatalog.create();
    const inPeriod = saleOf(store, "2026-08-10", C.CustomerId, "S-202608-001");
    const otherMonth = saleOf(store, "2026-07-31", C.CustomerId, "S-202607-001");
    store.upsertSales(inPeriod);
    store.upsertSales(otherMonth);

    const result = SettlementAutoCreateService.autoCreate(store, SettlementUnitKind.Receivable, FROM, TO, {
      importCarryovers: false,
    });

    expect(result.createdCount).toBe(1);
    const unit = store.findSettlementUnit(result.createdIds[0])!;
    expect(unit.partnerId).toBe(C.CustomerId);
    expect(unit.documentIds).toContain(inPeriod.id);
    expect(unit.documentIds).not.toContain(otherMonth.id);
    expect(store.findSales(inPeriod.id)!.settlementUnitId).toBe(unit.id);
    expect(unit.issueDate).toBe(store.today);
    expect(unit.transferDueDate).toBe(store.today);
  });

  it("Auto_create_receivable_filters_selected_partners", () => {
    const store = TestCatalog.create();
    const otherCustomer = "aaaaaaaa-0002-0002-0002-000000000088";
    store.upsertPartner(createPartner({ id: otherCustomer, name: "得意先C", isCustomer: true }));
    store.upsertSales(saleOf(store, "2026-08-10", C.CustomerId, "S-202608-001"));
    store.upsertSales(saleOf(store, "2026-08-11", otherCustomer, "S-202608-002"));

    const result = SettlementAutoCreateService.autoCreate(store, SettlementUnitKind.Receivable, FROM, TO, {
      importCarryovers: false,
      partnerIds: [otherCustomer],
    });

    expect(result.createdCount).toBe(1);
    expect(store.findSettlementUnit(result.createdIds[0])!.partnerId).toBe(otherCustomer);
  });

  it("List_receivable_candidates_excludes_already_billed_customers", () => {
    const store = TestCatalog.create();
    store.upsertSales(saleOf(store, "2026-08-10", C.CustomerId, "S-202608-001"));
    SettlementAutoCreateService.autoCreate(store, SettlementUnitKind.Receivable, FROM, TO, {
      importCarryovers: false,
    });

    const candidates = SettlementAutoCreateService.listCandidates(store, SettlementUnitKind.Receivable, FROM, TO);
    expect(candidates.some((p) => p.id === C.CustomerId)).toBe(false);
  });

  it("Auto_create_payable_filters_selected_partners", () => {
    const store = TestCatalog.create();
    const otherSupplier = "aaaaaaaa-0002-0002-0002-000000000099";
    store.upsertPartner(createPartner({ id: otherSupplier, name: "仕入先C", isSupplier: true }));
    store.upsertPurchase(purchaseOf(store, "2026-08-02", C.SupplierId, "P-202608-001"));
    store.upsertPurchase(purchaseOf(store, "2026-08-03", otherSupplier, "P-202608-002"));

    const result = SettlementAutoCreateService.autoCreate(store, SettlementUnitKind.Payable, FROM, TO, {
      importCarryovers: false,
      partnerIds: [otherSupplier],
    });

    expect(result.createdCount).toBe(1);
    expect(store.findSettlementUnit(result.createdIds[0])!.partnerId).toBe(otherSupplier);
  });

  it("List_payable_candidates_excludes_already_assigned_suppliers", () => {
    const store = TestCatalog.create();
    store.upsertPurchase(purchaseOf(store, "2026-08-02", C.SupplierId, "P-202608-001"));
    SettlementAutoCreateService.autoCreate(store, SettlementUnitKind.Payable, FROM, TO, { importCarryovers: false });

    const candidates = SettlementAutoCreateService.listCandidates(store, SettlementUnitKind.Payable, FROM, TO);
    expect(candidates.some((p) => p.id === C.SupplierId)).toBe(false);
  });

  it("List_payable_candidates_excludes_harvest", () => {
    const store = TestCatalog.create();
    const harvestOnly = "aaaaaaaa-0002-0002-0002-000000000077";
    store.upsertPartner(createPartner({ id: harvestOnly, name: "収穫のみ", isSupplier: true }));
    const harvest = purchase(
      store.newId,
      "2026-08-04",
      harvestOnly,
      "H-202608-001",
      standardLine(store.newId, C.PotatoSpecId, harvestOnly, D(1), 0, 0),
    );
    harvest.kind = PurchaseKind.Harvest;
    store.upsertPurchase(harvest);

    const candidates = SettlementAutoCreateService.listCandidates(store, SettlementUnitKind.Payable, FROM, TO);
    expect(candidates.some((p) => p.id === harvestOnly)).toBe(false);
  });

  it("Auto_create_payable_is_per_supplier", () => {
    const store = TestCatalog.create();
    const otherSupplier = "aaaaaaaa-0002-0002-0002-000000000099";
    store.upsertPartner(createPartner({ id: otherSupplier, name: "仕入先C", isSupplier: true }));
    store.upsertPurchase(purchaseOf(store, "2026-08-02", C.SupplierId, "P-202608-001"));
    store.upsertPurchase(purchaseOf(store, "2026-08-03", otherSupplier, "P-202608-002"));

    const result = SettlementAutoCreateService.autoCreate(store, SettlementUnitKind.Payable, FROM, TO, {
      importCarryovers: false,
    });

    expect(result.createdCount).toBe(2);
    expect(new Set(store.settlementUnits.map((u) => u.partnerId)).size).toBe(2);
    for (const id of result.createdIds) expect(store.findSettlementUnit(id)!.issueDate).toBe(store.today);
  });

  it("Auto_create_payable_filters_selected_item_categories", () => {
    const store = TestCatalog.create();
    const potato = purchaseOf(store, "2026-08-02", C.SupplierId, "P-202608-001");
    const weight = purchaseOf(store, "2026-08-03", C.SupplierId, "P-202608-002", C.WeightSpecId, 80);
    store.upsertPurchase(potato);
    store.upsertPurchase(weight);

    const result = SettlementAutoCreateService.autoCreate(store, SettlementUnitKind.Payable, FROM, TO, {
      importCarryovers: false,
      itemCategoryIds: [InMemoryAppDataStore.SweetPotatoCategoryId],
    });

    expect(result.createdCount).toBe(1);
    const unit = store.findSettlementUnit(result.createdIds[0])!;
    expect(unit.documentIds).toContain(potato.id);
    expect(unit.documentIds).not.toContain(weight.id);
  });

  it("Auto_create_payable_selected_categories_bundle_into_one_unit", () => {
    const store = TestCatalog.create();
    const potato = purchaseOf(store, "2026-08-02", C.SupplierId, "P-202608-001");
    const weight = purchaseOf(store, "2026-08-03", C.SupplierId, "P-202608-002", C.WeightSpecId, 80);
    store.upsertPurchase(potato);
    store.upsertPurchase(weight);

    const result = SettlementAutoCreateService.autoCreate(store, SettlementUnitKind.Payable, FROM, TO, {
      importCarryovers: false,
      itemCategoryIds: [InMemoryAppDataStore.SweetPotatoCategoryId, C.WeightCategoryId],
    });

    expect(result.createdCount).toBe(1);
    const unit = store.findSettlementUnit(result.createdIds[0])!;
    expect(unit.documentIds).toContain(potato.id);
    expect(unit.documentIds).toContain(weight.id);
  });

  it("List_payable_candidates_respects_item_categories", () => {
    const store = TestCatalog.create();
    const otherSupplier = "aaaaaaaa-0002-0002-0002-000000000099";
    store.upsertPartner(createPartner({ id: otherSupplier, name: "仕入先C", isSupplier: true }));
    store.upsertPurchase(purchaseOf(store, "2026-08-02", C.SupplierId, "P-202608-001"));
    store.upsertPurchase(purchaseOf(store, "2026-08-03", otherSupplier, "P-202608-002", C.WeightSpecId, 80));

    const potatoOnly = SettlementAutoCreateService.listCandidates(store, SettlementUnitKind.Payable, FROM, TO, [
      InMemoryAppDataStore.SweetPotatoCategoryId,
    ]);
    expect(potatoOnly.some((p) => p.id === C.SupplierId)).toBe(true);
    expect(potatoOnly.some((p) => p.id === otherSupplier)).toBe(false);
  });

  it("Auto_create_receivable_ignores_item_category_filter", () => {
    const store = TestCatalog.create();
    store.upsertSales(saleOf(store, "2026-08-10", C.CustomerId, "S-202608-001"));

    const result = SettlementAutoCreateService.autoCreate(store, SettlementUnitKind.Receivable, FROM, TO, {
      importCarryovers: false,
      itemCategoryIds: [C.WeightCategoryId],
    });

    expect(result.createdCount).toBe(1);
    expect(store.findSettlementUnit(result.createdIds[0])!.documentIds).toHaveLength(1);
  });
});
