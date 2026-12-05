// 責務: 区分（と子の加算区分・付帯数量区分）の入力の規則。画面とサーバーで同じものを使う
import { z } from "zod";

import { PRICING_MODES } from "./item-category-rules";
import { MasterId, MasterName } from "./master-input";

export const CreateItemCategoryInput = z.object({ name: MasterName });
export type CreateItemCategoryInput = z.infer<typeof CreateItemCategoryInput>;

const INT32_MAX = 2_147_483_647;

export const SurchargeRowInput = z.object({
  id: MasterId.optional(),
  name: z.string().trim().min(1, "加算区分の名称を入力してください。"),
  surchargeUnitPrice: z.number().int().min(0).max(INT32_MAX),
  isSuspended: z.boolean(),
});
export type SurchargeRowInput = z.infer<typeof SurchargeRowInput>;

export const AuxiliaryRowInput = z.object({
  id: MasterId.optional(),
  name: z.string().trim().min(1, "付帯数量区分の名称を入力してください。"),
  unitId: z.guid("付帯数量区分の単位を選択してください。"),
  isSuspended: z.boolean(),
});
export type AuxiliaryRowInput = z.infer<typeof AuxiliaryRowInput>;

export const UpdateItemCategoryInput = z.object({
  id: MasterId,
  version: z.number().int().min(1),
  name: MasterName,
  defaultTaxCategoryId: MasterId,
  pricingMode: z.enum(PRICING_MODES),
  tracksInventory: z.boolean(),
  splitInventoryBySupplier: z.boolean(),
  requiresStrictInboundQuantity: z.boolean(),
  allowsSurcharge: z.boolean(),
  allowsAuxiliaryQuantity: z.boolean(),
  allowsOwnHarvest: z.boolean(),
  allowsSettlementAdjustment: z.boolean(),
  usesSpecs: z.boolean(),
  printSpecOnDocuments: z.boolean(),
  surcharges: z.array(SurchargeRowInput),
  auxiliaries: z.array(AuxiliaryRowInput),
  updatePastNames: z.boolean(),
});
export type UpdateItemCategoryInput = z.infer<typeof UpdateItemCategoryInput>;
