// 責務: 端数処理の世代の入力の規則。画面とサーバーで同じものを使う
import { z } from "zod";

import { ROUNDING_METHODS, ROUNDING_TARGETS } from "./generations";
import { Id } from "@/core/id";

export const RoundingRuleInput = z.object({
  target: z.enum(ROUNDING_TARGETS),
  method: z.enum(ROUNDING_METHODS),
  effectiveFrom: z.iso.date("適用開始日を入力してください"),
});
export type RoundingRuleInput = z.infer<typeof RoundingRuleInput>;

export const UpdateRoundingRuleInput = RoundingRuleInput.extend({ id: Id });
export type UpdateRoundingRuleInput = z.infer<typeof UpdateRoundingRuleInput>;
