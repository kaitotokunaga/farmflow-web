// 責務: 単価表の Server Action（セッション → 入力の検証 → masters のユースケース → 画面の読み直し）
"use server";

import {
  createPriceRevision,
  CreatePriceRevisionInput,
  removePriceRevision,
  RemovePriceRevisionInput,
  savePriceCells,
  SavePriceCellsInput,
  updatePriceRevision,
  UpdatePriceRevisionInput,
} from "@/features/masters";
import { handleAction, type ActionResult } from "@/platform/action-result";
import { requireUser } from "@/platform/auth/require-user";

import { refreshOnOk } from "@/app/(app)/refresh-on-ok";

export async function createPriceRevisionAction(input: unknown): Promise<ActionResult<{ id: string }>> {
  const { userId } = await requireUser();
  return refreshOnOk(await handleAction(CreatePriceRevisionInput, input, (i) => createPriceRevision(userId, i)));
}

export async function updatePriceRevisionAction(input: unknown): Promise<ActionResult<void>> {
  const { userId } = await requireUser();
  return refreshOnOk(await handleAction(UpdatePriceRevisionInput, input, (i) => updatePriceRevision(userId, i)));
}

export async function removePriceRevisionAction(input: unknown): Promise<ActionResult<void>> {
  const { userId } = await requireUser();
  return refreshOnOk(await handleAction(RemovePriceRevisionInput, input, (i) => removePriceRevision(userId, i)));
}

export async function savePriceCellsAction(input: unknown): Promise<ActionResult<void>> {
  const { userId } = await requireUser();
  return refreshOnOk(await handleAction(SavePriceCellsInput, input, (i) => savePriceCells(userId, i)));
}
