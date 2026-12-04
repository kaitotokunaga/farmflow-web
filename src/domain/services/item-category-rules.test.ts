import { describe, expect, it } from "vitest";
import { PurchasePricingMode } from "../enums/domain-enums";
import { createItemCategory } from "../entities/masters";
import { applySettlementAdjustmentExclusive } from "./item-category-rules";

describe("ItemCategoryRulesTests", () => {
  it("ApplySettlementAdjustmentExclusive_when_off_does_not_change_other_flags", () => {
    const cat = createItemCategory({
      allowsSettlementAdjustment: false,
      purchasePricingMode: PurchasePricingMode.WeightSettlement,
      allowsOwnHarvest: true,
      usesSpecs: true,
      tracksInventory: true,
      splitInventoryBySupplier: true,
      allowsSurcharge: true,
      allowsAuxiliaryQuantity: true,
      requiresStrictInboundQuantity: true,
    });

    applySettlementAdjustmentExclusive(cat);

    expect(cat.purchasePricingMode).toBe(PurchasePricingMode.WeightSettlement);
    expect(cat.allowsOwnHarvest).toBe(true);
    expect(cat.usesSpecs).toBe(true);
    expect(cat.printSpecOnDocuments).toBe(true);
    expect(cat.tracksInventory).toBe(true);
    expect(cat.splitInventoryBySupplier).toBe(true);
    expect(cat.allowsSurcharge).toBe(true);
    expect(cat.allowsAuxiliaryQuantity).toBe(true);
    expect(cat.requiresStrictInboundQuantity).toBe(true);
  });

  it("ApplySettlementAdjustmentExclusive_when_on_forces_standard_and_other_options_off", () => {
    const cat = createItemCategory({
      allowsSettlementAdjustment: true,
      purchasePricingMode: PurchasePricingMode.WeightSettlement,
      allowsOwnHarvest: true,
      usesSpecs: true,
      printSpecOnDocuments: true,
      tracksInventory: true,
      splitInventoryBySupplier: true,
      allowsSurcharge: true,
      allowsAuxiliaryQuantity: true,
      requiresStrictInboundQuantity: true,
    });

    applySettlementAdjustmentExclusive(cat);

    expect(cat.purchasePricingMode).toBe(PurchasePricingMode.Standard);
    expect(cat.allowsOwnHarvest).toBe(false);
    expect(cat.usesSpecs).toBe(false);
    expect(cat.printSpecOnDocuments).toBe(false);
    expect(cat.tracksInventory).toBe(false);
    expect(cat.splitInventoryBySupplier).toBe(false);
    expect(cat.allowsSurcharge).toBe(false);
    expect(cat.allowsAuxiliaryQuantity).toBe(false);
    expect(cat.requiresStrictInboundQuantity).toBe(false);
    expect(cat.allowsSettlementAdjustment).toBe(true);
  });
});
