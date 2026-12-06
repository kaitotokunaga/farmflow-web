// 責務: 品目・規格の Server Action（セッション → 入力の検証 → masters のユースケース → 画面の読み直し）
"use server";

import {
  createItem,
  CreateItemInput,
  reorderItems,
  ReorderInput,
  reorderSpecs,
  ReorderSpecsInput,
  setItemSuspended,
  SetSuspendedInput,
  updateItem,
  UpdateItemInput,
} from "@/features/masters";
import { handleAction, type ActionResult } from "@/platform/action-result";
import { requireUser } from "@/platform/auth/require-user";

import { refreshOnOk } from "@/app/(app)/refresh-on-ok";

export async function createItemAction(input: unknown): Promise<ActionResult<{ id: string }>> {
  const { userId } = await requireUser();
  return refreshOnOk(await handleAction(CreateItemInput, input, (i) => createItem(userId, i)));
}

export async function updateItemAction(input: unknown): Promise<ActionResult<void>> {
  const { userId } = await requireUser();
  return refreshOnOk(await handleAction(UpdateItemInput, input, (i) => updateItem(userId, i)));
}

export async function setItemSuspendedAction(input: unknown): Promise<ActionResult<void>> {
  const { userId } = await requireUser();
  return refreshOnOk(await handleAction(SetSuspendedInput, input, (i) => setItemSuspended(userId, i)));
}

export async function reorderItemsAction(ids: unknown): Promise<ActionResult<void>> {
  const { userId } = await requireUser();
  return refreshOnOk(await handleAction(ReorderInput, ids, (i) => reorderItems(userId, i)));
}

export async function reorderSpecsAction(input: unknown): Promise<ActionResult<void>> {
  const { userId } = await requireUser();
  return refreshOnOk(await handleAction(ReorderSpecsInput, input, (i) => reorderSpecs(userId, i)));
}
