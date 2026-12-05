import { describe, expect, it } from "vitest";
import { createCompanyProfile, createPartner } from "../entities/masters";
import type { Spec } from "../entities/masters";
import { EMPTY_GUID, SystemPartners } from "../system-partners";
import { purchase, sequentialIds, TestCatalog } from "../testing/test-catalog";
import { InMemoryAppDataStore } from "./in-memory-app-data-store";

// Web 版のみ（読み込み範囲と変更の記録。WinUI 版の store は全件をメモリに持つため対応するテストはない）
describe("InMemoryAppDataStore", () => {
  it("unloaded_scope_throws", () => {
    const newId = sequentialIds();
    const store = new InMemoryAppDataStore({ today: "2026-08-01", now: new Date(0), newId });
    const purchaseOfA = purchase(newId, "2026-08-01", TestCatalog.SupplierId, "P-202608-001");
    store.load("purchases", [purchaseOfA], { kind: "partner", partnerIds: [TestCatalog.SupplierId] });

    expect(store.queryPurchasesForPartner(TestCatalog.SupplierId)).toHaveLength(1);
    expect(store.findPurchase(purchaseOfA.id)).toBe(purchaseOfA);
    expect(() => store.queryPurchasesForPartner(TestCatalog.CustomerId)).toThrow(/purchases/);
    expect(() => store.findPurchase(newId())).toThrow(/purchases/);
    expect(() => store.findSales(newId())).toThrow(/sales/); // 読み込んでいない表
  });

  it("removed_ids_are_known_absent_in_scoped_tables", () => {
    const newId = sequentialIds();
    const store = new InMemoryAppDataStore({ today: "2026-08-01", now: new Date(0), newId });
    const p1 = purchase(newId, "2026-08-01", TestCatalog.SupplierId, "P-202608-001");
    const p2 = purchase(newId, "2026-08-01", TestCatalog.SupplierId, "P-202608-002");
    store.load("purchases", [p1, p2], { kind: "ids", ids: [p1.id, p2.id] });

    store.removePurchase(p2.id);

    expect(store.findPurchase(p2.id)).toBeNull();
    expect(store.queryPurchasesByIds([p1.id, p2.id])).toEqual([p1]);
    expect(() => store.findPurchase(newId())).toThrow(/purchases/);
  });

  it("saving_an_unloaded_existing_row_throws_in_scoped_tables", () => {
    const newId = sequentialIds();
    const store = new InMemoryAppDataStore({ today: "2026-08-01", now: new Date(0), newId });
    store.load("purchases", [], { kind: "ids", ids: [] });

    const edited = purchase(newId, "2026-08-01", TestCatalog.SupplierId, "P-202608-001");
    edited.revisionNumber = 3; // DB では rev 3 の伝票を読み込まずに保存
    expect(() => store.upsertPurchase(edited, true, false)).toThrow(/purchases/);

    const created = purchase(newId, "2026-08-01", TestCatalog.SupplierId, "P-202608-001");
    store.upsertPurchase(created, true, false); // 新規は C# の既定のリビジョン 1
    expect(created.revisionNumber).toBe(1);
  });

  it("all_scope_find_returns_null_when_missing", () => {
    const store = TestCatalog.create();
    expect(store.findPartner("aaaaaaaa-9999-9999-9999-999999999999")).toBeNull();
    expect(store.findPurchase("aaaaaaaa-9999-9999-9999-999999999999")).toBeNull();
  });

  it("changes_record_upserts_and_removals", () => {
    const store = TestCatalog.create();
    const partner = createPartner({ id: "aaaaaaaa-0002-0002-0002-000000000099", name: "新規" });
    store.upsertPartner(partner);
    partner.name = "変更後";
    expect(store.changes().upserted.get("partners")).toEqual([partner]);
    expect(store.changes().upserted.get("partners")?.[0]).toBe(partner);

    store.upsertPartner(partner); // 同じ ID は 1 件
    expect(store.changes().upserted.get("partners")).toHaveLength(1);

    const rateId = "aaaaaaaa-0006-0006-0006-000000000001";
    store.removeTaxRate(rateId);
    expect(store.changes().removed.get("taxRates")).toEqual([rateId]);
    expect(store.taxRates.map((r) => r.id)).not.toContain(rateId);
  });

  it("upsert_company_syncs_system_partner_and_assigns_id", () => {
    const store = TestCatalog.create();
    const company = createCompanyProfile({ organizationName: "農場テスト", phone: "099-000-0000" });
    store.upsertCompany(company);

    expect(company.id).not.toBe(EMPTY_GUID);
    expect(store.company.id).toBe(company.id);
    expect(store.company).toBe(company);
    const system = store.findPartner(SystemPartners.CompanyPartnerId);
    expect(system?.name).toBe("農場テスト");
    expect(system?.phone).toBe("099-000-0000");
    expect(store.changes().upserted.get("company")).toEqual([company]);
    expect(store.changes().upserted.get("partners")).toEqual([system]);
  });

  it("upsert_item_records_item_and_its_specs", () => {
    const store = TestCatalog.create();
    const item = store.findItem(TestCatalog.PotatoItemId)!;
    store.upsertItem(item);
    expect(store.changes().upserted.get("items")).toEqual([item]);
    expect(
      store
        .changes()
        .upserted.get("specs")
        ?.map((s) => (s as Spec).id),
    ).toEqual(store.specs.filter((s) => s.itemId === item.id).map((s) => s.id));
  });

  it("upsert_company_keeps_existing_row_when_partner_sync_fails", () => {
    const newId = sequentialIds();
    const store = new InMemoryAppDataStore({ today: "2026-08-01", now: new Date(0), newId });
    const existing = createCompanyProfile({ id: newId(), organizationName: "既存" });
    store.load("company", [existing], { kind: "all" }); // partners は読み込んでいない
    expect(() => store.upsertCompany(createCompanyProfile({ organizationName: "新" }))).toThrow(/partners/);
    expect(store.company).toBe(existing);
  });
});
