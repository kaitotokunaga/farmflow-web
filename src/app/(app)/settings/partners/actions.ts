// 責務: 取引先の Server Action（セッション → 入力の検証 → masters のユースケース → 画面の読み直し）
"use server";

import {
  createPartner,
  CreatePartnerInput,
  setPartnerSuspended,
  SetSuspendedInput,
  updatePartner,
  UpdatePartnerInput,
} from "@/features/masters";
import { handleAction, type ActionResult } from "@/platform/action-result";
import { requireUser } from "@/platform/auth/require-user";

import { refreshOnOk } from "@/app/(app)/refresh-on-ok";

export async function createPartnerAction(input: unknown): Promise<ActionResult<{ id: string }>> {
  const { userId } = await requireUser();
  return refreshOnOk(await handleAction(CreatePartnerInput, input, (i) => createPartner(userId, i)));
}

export async function updatePartnerAction(input: unknown): Promise<ActionResult<void>> {
  const { userId } = await requireUser();
  return refreshOnOk(await handleAction(UpdatePartnerInput, input, (i) => updatePartner(userId, i)));
}

export async function setPartnerSuspendedAction(input: unknown): Promise<ActionResult<void>> {
  const { userId } = await requireUser();
  return refreshOnOk(await handleAction(SetSuspendedInput, input, (i) => setPartnerSuspended(userId, i)));
}
