// 責務: 区分の Server Action（セッション → 入力の検証 → masters のユースケース → 画面の読み直し）
"use server";

import {
  createItemCategory,
  CreateItemCategoryInput,
  reorderItemCategories,
  ReorderInput,
  setItemCategorySuspended,
  SetSuspendedInput,
  updateItemCategory,
  UpdateItemCategoryInput,
} from "@/features/masters";
import { handleAction, type ActionResult } from "@/platform/action-result";
import { requireUser } from "@/platform/auth/require-user";

import { refreshOnOk } from "@/app/(app)/refresh-on-ok";

export async function createItemCategoryAction(input: unknown): Promise<ActionResult<{ id: string }>> {
  const { userId } = await requireUser();
  return refreshOnOk(await handleAction(CreateItemCategoryInput, input, (i) => createItemCategory(userId, i)));
}

export async function updateItemCategoryAction(input: unknown): Promise<ActionResult<void>> {
  const { userId } = await requireUser();
  return refreshOnOk(await handleAction(UpdateItemCategoryInput, input, (i) => updateItemCategory(userId, i)));
}

export async function setItemCategorySuspendedAction(input: unknown): Promise<ActionResult<void>> {
  const { userId } = await requireUser();
  return refreshOnOk(await handleAction(SetSuspendedInput, input, (i) => setItemCategorySuspended(userId, i)));
}

export async function reorderItemCategoriesAction(ids: unknown): Promise<ActionResult<void>> {
  const { userId } = await requireUser();
  return refreshOnOk(await handleAction(ReorderInput, ids, (i) => reorderItemCategories(userId, i)));
}
