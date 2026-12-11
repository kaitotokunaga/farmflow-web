// 責務: 収穫の詳細の Server Action（セッション → 入力の検証 → purchases のユースケース → 画面の読み直し）
"use server";

import { refreshOnOk } from "@/app/(app)/refresh-on-ok";
import {
  DeletePurchaseInput,
  deleteHarvest,
  FixLineInput,
  fixPurchaseLine,
  SaveHarvestInput,
  saveHarvest,
  unfixPurchaseLine,
} from "@/features/purchases";
import { handleAction, type ActionResult } from "@/platform/action-result";
import { requireUser } from "@/platform/auth/require-user";

export async function saveHarvestAction(input: unknown): Promise<ActionResult<{ id: string; documentNumber: string }>> {
  const { userId } = await requireUser();
  return refreshOnOk(await handleAction(SaveHarvestInput, input, (i) => saveHarvest(userId, i)));
}

export async function deleteHarvestAction(input: unknown): Promise<ActionResult<void>> {
  const { userId } = await requireUser();
  return refreshOnOk(await handleAction(DeletePurchaseInput, input, (i) => deleteHarvest(userId, i)));
}

export async function fixLineAction(input: unknown): Promise<ActionResult<{ id: string; version: number }>> {
  const { userId } = await requireUser();
  return refreshOnOk(await handleAction(FixLineInput, input, (i) => fixPurchaseLine(userId, i)));
}

export async function unfixLineAction(input: unknown): Promise<ActionResult<{ id: string; version: number }>> {
  const { userId } = await requireUser();
  return refreshOnOk(await handleAction(FixLineInput, input, (i) => unfixPurchaseLine(userId, i)));
}
