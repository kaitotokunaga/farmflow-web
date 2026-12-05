// 責務: 区分の入力の規則のテスト
import { describe, expect, it } from "vitest";

import { CreateItemCategoryInput, SURCHARGE_PRICE_MESSAGE, UpdateItemCategoryInput } from "./item-category-input";

const id = "12121212-1212-1212-1212-121212121202";
const valid = {
  id,
  version: 1,
  name: "野菜",
  defaultTaxCategoryId: id,
  pricingMode: "standard",
  tracksInventory: true,
  splitInventoryBySupplier: false,
  requiresStrictInboundQuantity: false,
  allowsSurcharge: true,
  allowsAuxiliaryQuantity: true,
  allowsOwnHarvest: false,
  allowsSettlementAdjustment: false,
  usesSpecs: true,
  printSpecOnDocuments: false,
  surcharges: [{ name: "新しい加算", surchargeUnitPrice: 0, isSuspended: false }],
  auxiliaries: [{ name: "新しい付帯", unitId: id, isSuspended: false }],
  updatePastNames: false,
};

const messages = (r: { success: boolean; error?: { issues: { message: string }[] } }) =>
  r.error?.issues.map((i) => i.message) ?? [];

describe("CreateItemCategoryInput", () => {
  it("空白だけの名称を拒む", () => {
    expect(messages(CreateItemCategoryInput.safeParse({ name: "  " }))).toContain("名称を入力してください");
  });
});

describe("UpdateItemCategoryInput", () => {
  it("正しい入力を通す", () => {
    expect(UpdateItemCategoryInput.safeParse(valid).success).toBe(true);
  });
  it.each([-1, 1.5, 2147483648, NaN])("加算単価 %s を拒む", (p) => {
    const r = UpdateItemCategoryInput.safeParse({
      ...valid,
      surcharges: [{ ...valid.surcharges[0], surchargeUnitPrice: p }],
    });
    expect(messages(r)).toContain(SURCHARGE_PRICE_MESSAGE);
  });
  it("加算の名前が空白だけなら専用の誤り", () => {
    const r = UpdateItemCategoryInput.safeParse({ ...valid, surcharges: [{ ...valid.surcharges[0], name: "  " }] });
    expect(messages(r)).toContain("加算区分の名称を入力してください。");
  });
  it("付帯の名前が空白だけなら専用の誤り", () => {
    const r = UpdateItemCategoryInput.safeParse({ ...valid, auxiliaries: [{ ...valid.auxiliaries[0], name: " " }] });
    expect(messages(r)).toContain("付帯数量区分の名称を入力してください。");
  });
  it("付帯の単位が無ければ専用の誤り", () => {
    const noUnit = { name: "新しい付帯", isSuspended: false };
    const r = UpdateItemCategoryInput.safeParse({ ...valid, auxiliaries: [noUnit] });
    expect(messages(r)).toContain("付帯数量区分の単位を選択してください。");
  });
  it("金額計算方式が範囲外なら拒む", () => {
    expect(UpdateItemCategoryInput.safeParse({ ...valid, pricingMode: "x" }).success).toBe(false);
  });
});
