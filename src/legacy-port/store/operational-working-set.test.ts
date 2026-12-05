import { describe, expect, it } from "vitest";
import { Decimal } from "@/core/decimal";
import { PurchaseKind } from "../enums/domain-enums";
import { purchase, standardLine, TestCatalog } from "../testing/test-catalog";

describe("OperationalWorkingSetTests", () => {
  it("InMemory_discard_keeps_upserted_documents", () => {
    const store = TestCatalog.create();
    const doc = purchase(
      store.newId,
      "2026-08-01",
      TestCatalog.SupplierId,
      "P-202608-001",
      standardLine(store.newId, TestCatalog.PotatoSpecId, TestCatalog.SupplierId, Decimal.fromInt(10), 100, 1000),
    );
    store.upsertPurchase(doc);

    store.discardOperationalWorkingSet();

    expect(store.findPurchase(doc.id)).not.toBeNull();
    expect(store.findPurchase(doc.id)!.documentNumber).toBe("P-202608-001");
    expect(store.findPurchase(doc.id)!.kind).toBe(PurchaseKind.Purchase);
  });
});
