import { describe, expect, it } from "vitest";
import { Decimal } from "@/core/decimal";
import { PurchaseKind, SettlementUnitKind } from "../enums/domain-enums";
import { createSettlementUnit } from "../entities/inventory-and-settlements";
import { needsRenumber } from "../services/document-number-rules";
import { SystemPartners } from "../system-partners";
import { purchase, sale, standardLine, TestCatalog } from "../testing/test-catalog";
import type { InMemoryAppDataStore } from "./in-memory-app-data-store";

const D = (n: number) => Decimal.fromInt(n);
const line = (s: InMemoryAppDataStore, partnerId: string, qty: number, price: number, amount: number) =>
  standardLine(s.newId, TestCatalog.PotatoSpecId, partnerId, D(qty), price, amount);
const purchaseOn = (s: InMemoryAppDataStore, date: string, number: string) =>
  purchase(s.newId, date, TestCatalog.SupplierId, number, line(s, TestCatalog.SupplierId, 1, 100, 100));
const harvestOn = (s: InMemoryAppDataStore, date: string, number: string) => {
  const h = purchase(
    s.newId,
    date,
    SystemPartners.CompanyPartnerId,
    number,
    line(s, SystemPartners.CompanyPartnerId, 3, 0, 0),
  );
  h.kind = PurchaseKind.Harvest;
  return h;
};
const salesOn = (s: InMemoryAppDataStore, date: string, number: string) =>
  sale(s.newId, date, TestCatalog.CustomerId, number, TestCatalog.PotatoSpecId, D(1), 150, 150);

describe("DocumentNumberingTests", () => {
  it("Purchase_numbers_are_year_month_sequences", () => {
    const store = TestCatalog.create();
    expect(store.nextPurchaseDocumentNumber("2026-08-15")).toBe("P-202608-001");

    store.upsertPurchase(purchaseOn(store, "2026-08-15", "P-202608-001"));

    expect(store.nextPurchaseDocumentNumber("2026-08-15")).toBe("P-202608-002");
    expect(store.nextPurchaseDocumentNumber("2026-09-01")).toBe("P-202609-001");
  });

  it("Purchase_upsert_assigns_number_when_empty", () => {
    const store = TestCatalog.create();
    const document = purchaseOn(store, "2026-08-15", "");

    store.upsertPurchase(document);

    expect(document.documentNumber).toBe("P-202608-001");
    expect(store.findPurchase(document.id)!.documentNumber).toBe("P-202608-001");
  });

  it("Purchase_upsert_keeps_existing_number_when_period_matches", () => {
    const store = TestCatalog.create();
    const document = purchaseOn(store, "2026-08-01", "P-202608-001");

    store.upsertPurchase(document);

    expect(document.documentNumber).toBe("P-202608-001");
  });

  it("Sales_numbers_use_S_prefix", () => {
    const store = TestCatalog.create();
    expect(store.nextSalesDocumentNumber("2026-08-01")).toBe("S-202608-001");
    store.upsertSales(salesOn(store, "2026-08-01", "S-202608-001"));
    expect(store.nextSalesDocumentNumber("2026-08-01")).toBe("S-202608-002");
  });

  it("Sales_upsert_assigns_number_when_empty", () => {
    const store = TestCatalog.create();
    const document = salesOn(store, "2026-08-01", "");

    store.upsertSales(document);

    expect(document.documentNumber).toBe("S-202608-001");
  });

  it("Harvest_numbers_use_H_prefix_and_do_not_share_purchase_sequence", () => {
    const store = TestCatalog.create();
    store.upsertPurchase(purchaseOn(store, "2026-08-01", "P-202608-001"));

    expect(store.nextHarvestDocumentNumber("2026-08-01")).toBe("H-202608-001");
    store.upsertPurchase(harvestOn(store, "2026-08-01", "H-202608-001"));

    expect(store.nextHarvestDocumentNumber("2026-08-01")).toBe("H-202608-002");
    expect(store.nextPurchaseDocumentNumber("2026-08-01")).toBe("P-202608-002");
  });

  it("Harvest_upsert_assigns_number_when_empty", () => {
    const store = TestCatalog.create();
    const harvest = harvestOn(store, "2026-08-01", "");

    store.upsertPurchase(harvest);

    expect(harvest.documentNumber).toBe("H-202608-001");
  });

  it("Settlement_upsert_assigns_number_when_empty", () => {
    const store = TestCatalog.create();
    const unit = createSettlementUnit({
      id: store.newId(),
      kind: SettlementUnitKind.Receivable,
      partnerId: TestCatalog.CustomerId,
      name: "テスト",
      issueDate: "2026-08-15",
      unitNumber: "",
    });

    store.upsertSettlementUnit(unit);

    expect(unit.unitNumber).toBe("INV-202608-001");
  });

  it.each([
    ["P-202608-003", "2026-08-20", false],
    ["P-202608-003", "2026-09-05", true],
    ["P-202608-003", "2025-08-05", true],
    ["", "2026-09-05", false],
    ["手書き番号", "2026-09-05", false],
  ])("NeedsRenumber_only_when_year_month_differs(%s, %s)", (number, date, expected) => {
    expect(needsRenumber(number, date)).toBe(expected);
  });

  it("Purchase_is_renumbered_when_month_changes", () => {
    const store = TestCatalog.create();
    const document = purchaseOn(store, "2026-08-15", "");
    store.upsertPurchase(document);
    expect(document.documentNumber).toBe("P-202608-001");

    document.purchaseDate = "2026-09-05";
    store.upsertPurchase(document);

    expect(document.documentNumber).toBe("P-202609-001");
    expect(store.findPurchase(document.id)!.documentNumber).toBe("P-202609-001");
  });

  it("Purchase_keeps_number_within_same_month", () => {
    const store = TestCatalog.create();
    const document = purchaseOn(store, "2026-08-15", "");
    store.upsertPurchase(document);

    document.purchaseDate = "2026-08-28";
    store.upsertPurchase(document);

    expect(document.documentNumber).toBe("P-202608-001");
  });

  it("Renumbering_leaves_other_documents_untouched", () => {
    const store = TestCatalog.create();
    const moved = purchaseOn(store, "2026-08-10", "");
    const kept = purchaseOn(store, "2026-08-10", "");
    store.upsertPurchase(moved);
    store.upsertPurchase(kept);
    expect(kept.documentNumber).toBe("P-202608-002");

    moved.purchaseDate = "2026-09-01";
    store.upsertPurchase(moved);

    expect(moved.documentNumber).toBe("P-202609-001");
    expect(store.findPurchase(kept.id)!.documentNumber).toBe("P-202608-002");
  });

  it("Harvest_is_renumbered_when_month_changes", () => {
    const store = TestCatalog.create();
    const harvest = harvestOn(store, "2026-08-01", "");
    store.upsertPurchase(harvest);
    expect(harvest.documentNumber).toBe("H-202608-001");

    harvest.purchaseDate = "2026-09-01";
    store.upsertPurchase(harvest);

    expect(harvest.documentNumber).toBe("H-202609-001");
  });

  it("Sales_is_renumbered_when_month_changes", () => {
    const store = TestCatalog.create();
    const document = salesOn(store, "2026-08-01", "");
    store.upsertSales(document);
    expect(document.documentNumber).toBe("S-202608-001");

    document.salesDate = "2026-09-03";
    store.upsertSales(document);

    expect(document.documentNumber).toBe("S-202609-001");
  });

  it("Settlement_is_renumbered_when_issue_month_changes", () => {
    const store = TestCatalog.create();
    const unit = createSettlementUnit({
      id: store.newId(),
      kind: SettlementUnitKind.Receivable,
      partnerId: TestCatalog.CustomerId,
      name: "テスト",
      issueDate: "2026-08-15",
      unitNumber: "",
    });
    store.upsertSettlementUnit(unit);
    expect(unit.unitNumber).toBe("INV-202608-001");

    unit.issueDate = "2026-09-15";
    store.upsertSettlementUnit(unit);

    expect(unit.unitNumber).toBe("INV-202609-001");
  });

  // ---- Web 版のみ ----

  it("allocate_sequence_receives_scope_and_period", () => {
    const calls: [string, string][] = [];
    const store = TestCatalog.create({ allocateSequence: (s, p) => (calls.push([s, p]), 7) });
    store.upsertPurchase(harvestOn(store, "2026-08-31", ""));
    const s = salesOn(store, "2026-09-01", "");
    store.upsertSales(s);
    expect(calls).toEqual([
      ["H", "202608"],
      ["S", "202609"],
    ]);
    expect(store.findSales(s.id)!.documentNumber).toBe("S-202609-007");
  });

  it("allocate_sequence_is_used_for_next_numbers_and_unit_numbers", () => {
    const store = TestCatalog.create({ allocateSequence: () => 12 });
    expect(store.nextPurchaseDocumentNumber("2026-08-15")).toBe("P-202608-012");
    expect(store.nextSettlementUnitNumber(0, "2026-08-15")).toBe("INV-202608-012"); // Receivable
    expect(store.nextSettlementUnitNumber(1, "2026-08-15")).toBe("PAY-202608-012"); // Payable
  });

  it("revision_created_at_and_harvest_normalization", () => {
    const store = TestCatalog.create();
    const harvest = harvestOn(store, "2026-08-01", "");
    harvest.defaultPartnerId = null;
    harvest.taxAmount = 99;
    store.upsertPurchase(harvest);
    expect(harvest.revisionNumber).toBe(1);
    expect(harvest.createdAt).toEqual(store.now);
    expect(harvest.defaultPartnerId).toBe(SystemPartners.CompanyPartnerId);
    expect(harvest.taxAmount).toBe(0);

    store.upsertPurchase(harvest);
    expect(harvest.revisionNumber).toBe(2);
    store.upsertPurchase(harvest, false);
    expect(harvest.revisionNumber).toBe(2);
  });

  it("remove_missing_id_in_scoped_table_throws_but_all_scope_is_noop", () => {
    const store = TestCatalog.create();
    const missing = "aaaaaaaa-9999-9999-9999-999999999999";
    expect(() => store.removePurchase(missing)).not.toThrow();
    store.load("purchases", [], { kind: "partner", partnerIds: [TestCatalog.SupplierId] });
    expect(() => store.removePurchase(missing)).toThrow(/outside the loaded scope/);
    store.load("purchases", [], { kind: "all" });
    const doc = purchaseOn(store, "2026-08-01", "P-202608-001");
    store.upsertPurchase(doc);
    store.removePurchase(doc.id);
    expect(store.findPurchase(doc.id)).toBeNull();
    expect(store.changes().removed.get("purchases")).toEqual([doc.id]);
  });
});
