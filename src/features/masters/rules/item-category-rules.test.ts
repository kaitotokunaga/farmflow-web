// 責務: 区分の旗の依存と一覧の題の規則のテスト。legacy の ItemCategoryRulesTests 2 件の期待値を含む
import { describe, expect, it } from "vitest";

import {
  categorySubtitle,
  NEW_CATEGORY_DEFAULTS,
  normalizeCategoryFlags,
  type CategoryFlags,
} from "./item-category-rules";

const allOff: CategoryFlags = {
  pricingMode: "standard",
  tracksInventory: false,
  splitInventoryBySupplier: false,
  requiresStrictInboundQuantity: false,
  allowsSurcharge: false,
  allowsAuxiliaryQuantity: false,
  allowsOwnHarvest: false,
  allowsSettlementAdjustment: false,
  usesSpecs: false,
  printSpecOnDocuments: false,
};

describe("ItemCategoryRulesTests", () => {
  it("ApplySettlementAdjustmentExclusive_when_off_does_not_change_other_flags", () => {
    const input: CategoryFlags = {
      ...allOff,
      pricingMode: "weight_settlement",
      allowsOwnHarvest: true,
      usesSpecs: true,
      printSpecOnDocuments: true,
      tracksInventory: true,
      splitInventoryBySupplier: true,
      allowsSurcharge: true,
      allowsAuxiliaryQuantity: true,
      requiresStrictInboundQuantity: true,
    };
    expect(normalizeCategoryFlags(input)).toEqual(input);
  });

  it("旗の列以外（id・version など）は返さない", () => {
    const out = normalizeCategoryFlags({ ...NEW_CATEGORY_DEFAULTS, id: "x", version: 3 } as CategoryFlags);
    expect(out).not.toHaveProperty("version");
    expect(out).not.toHaveProperty("id");
    expect(out).not.toHaveProperty("defaultTaxCategoryId");
  });

  it("ApplySettlementAdjustmentExclusive_when_on_forces_standard_and_other_options_off", () => {
    const out = normalizeCategoryFlags({
      pricingMode: "weight_settlement",
      allowsSettlementAdjustment: true,
      allowsOwnHarvest: true,
      usesSpecs: true,
      printSpecOnDocuments: true,
      tracksInventory: true,
      splitInventoryBySupplier: true,
      allowsSurcharge: true,
      allowsAuxiliaryQuantity: true,
      requiresStrictInboundQuantity: true,
    });
    expect(out).toEqual({ ...allOff, allowsSettlementAdjustment: true });
  });
});

describe("normalizeCategoryFlags の依存", () => {
  it("在庫 OFF なら仕入先分割と入庫厳密は OFF", () => {
    const out = normalizeCategoryFlags({
      ...allOff,
      pricingMode: "weight_settlement",
      splitInventoryBySupplier: true,
      requiresStrictInboundQuantity: true,
    });
    expect(out.splitInventoryBySupplier).toBe(false);
    expect(out.requiresStrictInboundQuantity).toBe(false);
  });

  it("在庫 ON でも標準なら入庫厳密は OFF、仕入先分割は残る", () => {
    const out = normalizeCategoryFlags({
      ...allOff,
      tracksInventory: true,
      splitInventoryBySupplier: true,
      requiresStrictInboundQuantity: true,
    });
    expect(out.requiresStrictInboundQuantity).toBe(false);
    expect(out.splitInventoryBySupplier).toBe(true);
  });

  it("規格 OFF なら規格印字は OFF", () => {
    expect(normalizeCategoryFlags({ ...allOff, printSpecOnDocuments: true }).printSpecOnDocuments).toBe(false);
  });

  it("新しいオブジェクトを返し、入力を書き換えない", () => {
    const input = { ...allOff, printSpecOnDocuments: true };
    const out = normalizeCategoryFlags(input);
    expect(out).not.toBe(input);
    expect(input.printSpecOnDocuments).toBe(true);
  });
});

describe("categorySubtitle", () => {
  it("全部 OFF・標準", () => {
    expect(categorySubtitle(allOff)).toBe("標準");
  });
  it("在庫・規格 ON・重量清算", () => {
    expect(
      categorySubtitle({ ...allOff, tracksInventory: true, usesSpecs: true, pricingMode: "weight_settlement" }),
    ).toBe("在庫 / 規格 / 重量清算");
  });
  it("6 つ全部 ON", () => {
    expect(
      categorySubtitle({
        ...allOff,
        tracksInventory: true,
        allowsOwnHarvest: true,
        allowsSettlementAdjustment: true,
        usesSpecs: true,
        allowsSurcharge: true,
        allowsAuxiliaryQuantity: true,
      }),
    ).toBe("在庫 / 収穫 / 調整 / 規格 / 加算 / 付帯 / 標準");
  });
});

describe("NEW_CATEGORY_DEFAULTS", () => {
  it("在庫 ON・規格 ON・軽減、他は OFF・標準", () => {
    expect(NEW_CATEGORY_DEFAULTS).toEqual({
      ...allOff,
      tracksInventory: true,
      usesSpecs: true,
      defaultTaxCategoryId: "12121212-1212-1212-1212-121212121202",
    });
  });
});
