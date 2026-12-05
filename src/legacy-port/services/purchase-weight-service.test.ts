// 責務: 仕入の重量清算の判定・数量同期を固定する。WinUI 版 PurchaseWeightServiceTests（FarmFlow.Domain.Tests/PurchaseWeightServiceTests.cs）10 件の移植と、Web 版のみの検査
import { describe, expect, it } from "vitest";
import { Decimal } from "@/core/decimal";
import { PurchaseKind, PurchasePricingMode, PurchaseWeightStatus } from "../enums/domain-enums";
import { createItemCategory } from "../entities/masters";
import { createPurchaseLine } from "../entities/documents";
import { InMemoryAppDataStore } from "../store/in-memory-app-data-store";
import { TestCatalog, purchase, sequentialIds, standardLine } from "../testing/test-catalog";
import { WellKnownTaxCategories } from "../well-known-tax-categories";
import {
  getDocumentWeightStatus,
  inventoryContribution,
  isDocumentWeightUnconfirmed,
  isLineWeightUnconfirmed,
  isWeightSettlement,
  showsGrossAndSettlementInDetail,
  syncQuantities,
} from "./purchase-weight-service";

const d = Decimal.parse;
const newId = sequentialIds("00000000-0000-4000-8000-1");
const weightLine = (gross: string, inbound: string, quantity: string) =>
  createPurchaseLine({
    specId: TestCatalog.WeightSpecId,
    partnerId: TestCatalog.SupplierId,
    grossQuantity: d(gross),
    inboundQuantity: d(inbound),
    quantity: d(quantity),
    taxCategoryId: WellKnownTaxCategories.NonTaxable,
  });

describe("PurchaseWeightServiceTests", () => {
  it("Standard_pricing_syncs_gross_and_inbound_to_quantity", () => {
    const store = TestCatalog.create();
    const category = store.findItemCategory(InMemoryAppDataStore.SweetPotatoCategoryId);
    const line = createPurchaseLine({ quantity: d("12.5"), grossQuantity: d("1"), inboundQuantity: d("2") });

    syncQuantities(line, category, false);

    expect(line.grossQuantity?.eq(d("12.5"))).toBe(true);
    expect(line.inboundQuantity.eq(d("12.5"))).toBe(true);
    expect(line.quantity.eq(d("12.5"))).toBe(true);
    expect(isLineWeightUnconfirmed(line, category)).toBe(false);
  });

  it("Weight_settlement_inventory_contribution_is_inbound_not_settled_quantity", () => {
    const store = TestCatalog.create();
    const category = store.findItemCategory(TestCatalog.WeightCategoryId);
    const line = weightLine("100", "90", "80");

    expect(inventoryContribution(line).eq(d("90"))).toBe(true);
    expect(isLineWeightUnconfirmed(line, category)).toBe(false);
  });

  it("Weight_settlement_without_strict_inbound_copies_gross_to_inbound", () => {
    const category = createItemCategory({
      purchasePricingMode: PurchasePricingMode.WeightSettlement,
      requiresStrictInboundQuantity: false,
      tracksInventory: true,
    });
    const line = createPurchaseLine({ grossQuantity: d("42"), inboundQuantity: d("1"), quantity: d("0") });

    syncQuantities(line, category, true);

    expect(line.inboundQuantity.eq(d("42"))).toBe(true);
    expect(line.quantity.eq(d("0"))).toBe(true);
  });

  it("Weight_settlement_quantity_zero_is_unconfirmed", () => {
    const store = TestCatalog.create();
    const category = store.findItemCategory(TestCatalog.WeightCategoryId);
    const line = weightLine("50", "50", "0");

    expect(isWeightSettlement(category)).toBe(true);
    expect(isLineWeightUnconfirmed(line, category)).toBe(true);
  });

  it("Document_weight_unconfirmed_follows_purchase_lines", () => {
    const store = TestCatalog.create();
    const doc = purchase(newId, "2026-08-01", TestCatalog.SupplierId, "P-202608-001", weightLine("10", "10", "0"));
    store.upsertPurchase(doc);

    expect(getDocumentWeightStatus(store, doc)).toBe(PurchaseWeightStatus.Unconfirmed);
    expect(isDocumentWeightUnconfirmed(store, doc)).toBe(true);
  });

  it("Standard_only_purchase_is_weight_status_not_applicable", () => {
    const store = TestCatalog.create();
    const doc = purchase(
      newId,
      "2026-08-01",
      TestCatalog.SupplierId,
      "P-202608-002",
      standardLine(newId, TestCatalog.PotatoSpecId, TestCatalog.SupplierId, d("10"), 100, 1000),
    );
    store.upsertPurchase(doc);

    expect(getDocumentWeightStatus(store, doc)).toBe(PurchaseWeightStatus.NotApplicable);
    expect(isDocumentWeightUnconfirmed(store, doc)).toBe(false);
  });

  it("Weight_settlement_with_settled_quantity_is_confirmed", () => {
    const store = TestCatalog.create();
    const doc = purchase(newId, "2026-08-01", TestCatalog.SupplierId, "P-202608-003", weightLine("10", "10", "8"));
    store.upsertPurchase(doc);

    expect(getDocumentWeightStatus(store, doc)).toBe(PurchaseWeightStatus.Confirmed);
  });

  it("Weight_settlement_negative_quantity_is_confirmed", () => {
    const store = TestCatalog.create();
    const category = store.findItemCategory(TestCatalog.WeightCategoryId);

    expect(isLineWeightUnconfirmed(weightLine("50", "50", "-1"), category)).toBe(false);
  });

  it("Mixed_standard_and_unconfirmed_weight_line_is_unconfirmed", () => {
    const store = TestCatalog.create();
    const doc = purchase(
      newId,
      "2026-08-01",
      TestCatalog.SupplierId,
      "P-202608-004",
      standardLine(newId, TestCatalog.PotatoSpecId, TestCatalog.SupplierId, d("5"), 100, 500),
      weightLine("10", "10", "0"),
    );
    store.upsertPurchase(doc);

    expect(getDocumentWeightStatus(store, doc)).toBe(PurchaseWeightStatus.Unconfirmed);
  });

  it("Detail_shows_gross_and_settlement_only_for_purchase_weight_lines", () => {
    const store = TestCatalog.create();
    const weight = store.findItemCategory(TestCatalog.WeightCategoryId);
    const standard = store.findItemCategory(InMemoryAppDataStore.SweetPotatoCategoryId);
    expect(showsGrossAndSettlementInDetail(PurchaseKind.Purchase, weight)).toBe(true);
    expect(showsGrossAndSettlementInDetail(PurchaseKind.Harvest, weight)).toBe(false);
    expect(showsGrossAndSettlementInDetail(PurchaseKind.Purchase, standard)).toBe(false);
  });

  // Web 版のみ: store の queryWeightUnconfirmedPurchaseIds は未確定の仕入伝票 ID だけを返す
  it("queryWeightUnconfirmedPurchaseIds_returns_only_unconfirmed_purchases", () => {
    const store = TestCatalog.create();
    const bad = purchase(newId, "2026-08-01", TestCatalog.SupplierId, "P-202608-001", weightLine("10", "10", "0"));
    const ok = purchase(newId, "2026-08-01", TestCatalog.SupplierId, "P-202608-002", weightLine("10", "10", "8"));
    store.upsertPurchase(bad);
    store.upsertPurchase(ok);

    expect(store.queryWeightUnconfirmedPurchaseIds()).toEqual([bad.id]);
  });
});
