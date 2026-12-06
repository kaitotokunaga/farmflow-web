// 責務: 端数処理の世代の Server Action（セッション → 入力の検証 → masters のユースケース → 画面の読み直し）
"use server";

import { addRoundingRule, RoundingRuleInput, updateRoundingRule, UpdateRoundingRuleInput } from "@/features/masters";
import { handleAction, type ActionResult } from "@/platform/action-result";
import { requireUser } from "@/platform/auth/require-user";

import { refreshOnOk } from "@/app/(app)/refresh-on-ok";

export async function addRoundingRuleAction(input: unknown): Promise<ActionResult<void>> {
  const { userId } = await requireUser();
  return refreshOnOk(await handleAction(RoundingRuleInput, input, (i) => addRoundingRule(userId, i)));
}

export async function updateRoundingRuleAction(input: unknown): Promise<ActionResult<void>> {
  const { userId } = await requireUser();
  return refreshOnOk(await handleAction(UpdateRoundingRuleInput, input, (i) => updateRoundingRule(userId, i)));
}
