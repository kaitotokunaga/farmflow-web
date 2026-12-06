// 責務: 単位の Server Action（セッション → 入力の検証 → masters のユースケース → 画面の読み直し）
"use server";

import {
  createUnit,
  CreateUnitInput,
  reorderUnits,
  ReorderInput,
  setUnitSuspended,
  SetSuspendedInput,
  updateUnit,
  UpdateUnitInput,
} from "@/features/masters";
import { handleAction, type ActionResult } from "@/platform/action-result";
import { requireUser } from "@/platform/auth/require-user";

import { refreshOnOk } from "@/app/(app)/refresh-on-ok";

export async function createUnitAction(input: unknown): Promise<ActionResult<{ id: string }>> {
  const { userId } = await requireUser();
  return refreshOnOk(await handleAction(CreateUnitInput, input, (i) => createUnit(userId, i)));
}

export async function updateUnitAction(input: unknown): Promise<ActionResult<void>> {
  const { userId } = await requireUser();
  return refreshOnOk(await handleAction(UpdateUnitInput, input, (i) => updateUnit(userId, i)));
}

export async function setUnitSuspendedAction(input: unknown): Promise<ActionResult<void>> {
  const { userId } = await requireUser();
  return refreshOnOk(await handleAction(SetSuspendedInput, input, (i) => setUnitSuspended(userId, i)));
}

export async function reorderUnitsAction(ids: unknown): Promise<ActionResult<void>> {
  const { userId } = await requireUser();
  return refreshOnOk(await handleAction(ReorderInput, ids, (i) => reorderUnits(userId, i)));
}
