// 責務: 区分（と子の加算区分・付帯数量区分）の入力の規則。画面とサーバーで同じものを使う
import { z } from "zod";

import { PRICING_MODES } from "./item-category-rules";
import { Id, requiredId } from "@/core/id";

import { MasterName } from "./master-input";

export const CreateItemCategoryInput = z.object({ name: MasterName });
export type CreateItemCategoryInput = z.infer<typeof CreateItemCategoryInput>;

const INT32_MAX = 2_147_483_647;
export const SURCHARGE_PRICE_MESSAGE = "加算単価は 0 以上の整数で入力してください。";

export const SurchargeRowInput = z.object({
  id: Id.optional(),
  name: z.string().trim().min(1, "加算区分の名称を入力してください。"),
  surchargeUnitPrice: z
    .number({ error: SURCHARGE_PRICE_MESSAGE })
    .int(SURCHARGE_PRICE_MESSAGE)
    .min(0, SURCHARGE_PRICE_MESSAGE)
    .max(INT32_MAX, SURCHARGE_PRICE_MESSAGE),
  isSuspended: z.boolean(),
});
export type SurchargeRowInput = z.infer<typeof SurchargeRowInput>;

export const AuxiliaryRowInput = z.object({
  id: Id.optional(),
  name: z.string().trim().min(1, "付帯数量区分の名称を入力してください。"),
  unitId: requiredId("付帯数量区分の単位を選択してください。"),
  isSuspended: z.boolean(),
});
export type AuxiliaryRowInput = z.infer<typeof AuxiliaryRowInput>;

export const UpdateItemCategoryInput = z.object({
  id: Id,
  version: z.number().int().min(1),
  name: MasterName,
  defaultTaxCategoryId: Id,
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
