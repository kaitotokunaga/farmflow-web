// 責務: 税率区分と消費税率の世代の入力の規則。画面とサーバーで同じものを使う
import { z } from "zod";

import { MasterId, MasterName } from "./master-input";

export const CreateTaxCategoryInput = z.object({ name: MasterName, isZeroRate: z.boolean() });
export type CreateTaxCategoryInput = z.infer<typeof CreateTaxCategoryInput>;

export const UpdateTaxCategoryInput = CreateTaxCategoryInput.extend({ id: MasterId, version: z.number().int().min(1) });
export type UpdateTaxCategoryInput = z.infer<typeof UpdateTaxCategoryInput>;

/** 0 以上 100 未満、小数 2 桁まで（DB の numeric(5,2) と CHECK） */
export const RatePercent = z
  .string()
  .trim()
  .regex(/^\d{1,2}(\.\d{1,2})?$/, "0 以上 100 未満、小数 2 桁までで入力してください");

const EffectiveFrom = z.iso.date("適用開始日を入力してください");

/** 世代の操作は親（税率区分）の version で止める（設計 §4.3.1） */
export const TaxRateInput = z.object({
  taxCategoryId: MasterId,
  categoryVersion: z.number().int().min(1),
  ratePercent: RatePercent,
  effectiveFrom: EffectiveFrom,
});
export type TaxRateInput = z.infer<typeof TaxRateInput>;

export const UpdateTaxRateInput = TaxRateInput.extend({ id: MasterId });
export type UpdateTaxRateInput = z.infer<typeof UpdateTaxRateInput>;

/** 取り消しは打って確かめる（区分名とパーセンテージ。照合はサーバーでも行う） */
export const RemoveTaxRateInput = z.object({
  id: MasterId,
  taxCategoryId: MasterId,
  categoryVersion: z.number().int().min(1),
  typedName: z.string(),
  typedPercent: z.string(),
});
export type RemoveTaxRateInput = z.infer<typeof RemoveTaxRateInput>;
