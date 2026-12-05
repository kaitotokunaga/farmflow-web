import { describe, expect, it } from "vitest";
import { Decimal } from "@/core/decimal";
import { PurchaseKind, ShippingStatus } from "../enums/domain-enums";
import { purchase, sale, standardLine, TestCatalog } from "../testing/test-catalog";

const D = (n: number) => Decimal.fromInt(n);

describe("DocumentQueryTests", () => {
  it("QueryPurchases_filters_kind_and_period", () => {
    const store = TestCatalog.create();
    const line = (q: number, a: number) =>
      standardLine(store.newId, TestCatalog.PotatoSpecId, TestCatalog.SupplierId, D(q), 100, a);
    store.upsertPurchase(purchase(store.newId, "2026-07-15", TestCatalog.SupplierId, "P-202607-001", line(1, 100)));
    store.upsertPurchase(purchase(store.newId, "2026-08-02", TestCatalog.SupplierId, "P-202608-001", line(2, 200)));

    const august = store.queryPurchases("2026-08-01", "2026-08-31", PurchaseKind.Purchase);
    expect(august).toHaveLength(1);
    expect(august[0].documentNumber).toBe("P-202608-001");
    expect(store.queryPurchases("2026-08-01", "2026-08-31", PurchaseKind.Harvest)).toEqual([]);
  });

  it("QueryPurchasesUnsettled_excludes_assigned", () => {
    const store = TestCatalog.create();
    const line = () => standardLine(store.newId, TestCatalog.PotatoSpecId, TestCatalog.SupplierId, D(1), 100, 100);
    const open = purchase(store.newId, "2026-08-01", TestCatalog.SupplierId, "P-202608-001", line());
    const assigned = purchase(store.newId, "2026-08-02", TestCatalog.SupplierId, "P-202608-002", line());
    assigned.settlementUnitId = store.newId();
    store.upsertPurchase(open);
    store.upsertPurchase(assigned);

    const unsettled = store.queryPurchasesUnsettled();
    expect(unsettled).toHaveLength(1);
    expect(unsettled[0].id).toBe(open.id);
  });

  it("QuerySalesUnshipped_is_pending_only", () => {
    const store = TestCatalog.create();
    const mk = (date: string, number: string) =>
      sale(store.newId, date, TestCatalog.CustomerId, number, TestCatalog.PotatoSpecId, D(1), 100, 100);
    const pending = mk("2026-08-01", "S-202608-001");
    const shipped = mk("2026-08-02", "S-202608-002");
    shipped.shippingStatus = ShippingStatus.Shipped;
    store.upsertSales(pending);
    store.upsertSales(shipped);

    const unshipped = store.querySalesUnshipped();
    expect(unshipped).toHaveLength(1);
    expect(unshipped[0].id).toBe(pending.id);
    expect(store.querySales("2026-08-01", "2026-08-31")).toHaveLength(2);
  });

  // ---- Web 版のみ（partner の範囲） ----

  it("partner_scope_queries_are_filtered_and_see_upserted_rows", () => {
    const store = TestCatalog.create();
    const mk = (partner: string, number: string) =>
      purchase(
        store.newId,
        "2026-08-01",
        partner,
        number,
        standardLine(store.newId, TestCatalog.PotatoSpecId, partner, D(1), 100, 100),
      );
    const a = mk(TestCatalog.SupplierId, "P-202608-001");
    store.load("purchases", [a], { kind: "partner", partnerIds: [TestCatalog.SupplierId] });

    const other = mk(TestCatalog.CustomerId, "P-202608-002"); // 読み込んでいない取引先の新しい行
    store.upsertPurchase(other);

    expect(store.queryPurchasesForPartner(TestCatalog.SupplierId).map((p) => p.id)).toEqual([a.id]);
    expect(store.queryPurchasesAssignableToPartner(TestCatalog.SupplierId).map((p) => p.id)).toEqual([a.id]);
    expect(store.findPurchase(other.id)).toBe(other);
    expect(() => store.queryPurchasesForPartner(TestCatalog.CustomerId)).toThrow(/purchases/);
    expect(() => store.removePurchase("aaaaaaaa-9999-9999-9999-999999999999")).toThrow(/purchases/);
  });
});
