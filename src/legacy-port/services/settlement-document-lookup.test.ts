// 責務: 請求／支払詳細用の伝票一括解決を固定する。Web 版のみの検査（WinUI 版 SettlementDocumentLookup に直接のテストはない）
import { describe, expect, it } from "vitest";
import { SettlementUnitKind } from "../enums/domain-enums";
import { createSettlementUnit } from "../entities/inventory-and-settlements";
import { TestCatalog, purchase, sequentialIds } from "../testing/test-catalog";
import { SettlementDocumentLookup } from "./settlement-document-lookup";

const newId = sequentialIds("00000000-0000-4000-8000-3");

describe("SettlementDocumentLookup", () => {
  it("resolves purchases for Payable units and returns null for unknown ids", () => {
    const store = TestCatalog.create();
    const doc = purchase(newId, "2026-08-01", TestCatalog.SupplierId, "P-202608-001");
    store.upsertPurchase(doc);
    const unit = createSettlementUnit({ kind: SettlementUnitKind.Payable, documentIds: [doc.id] });

    const lookup = SettlementDocumentLookup.forUnit(store, unit);
    expect(lookup.findPurchase(doc.id)?.id).toBe(doc.id);
    expect(lookup.findPurchase("nope")).toBeNull();
    expect(lookup.findSales(doc.id)).toBeNull();
    expect(SettlementDocumentLookup.forUnits(store, [unit]).findPurchase(doc.id)?.id).toBe(doc.id);
  });
});
