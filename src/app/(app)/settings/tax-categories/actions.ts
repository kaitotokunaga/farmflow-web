// 責務: 消費税（税率区分と消費税率の世代）の Server Action（セッション → 入力の検証 → masters のユースケース → 画面の読み直し）
"use server";

import {
  addTaxRate,
  createTaxCategory,
  CreateTaxCategoryInput,
  removeTaxRate,
  RemoveTaxRateInput,
  ReorderInput,
  reorderTaxCategories,
  SetSuspendedInput,
  setTaxCategorySuspended,
  TaxRateInput,
  updateTaxCategory,
  UpdateTaxCategoryInput,
  updateTaxRate,
  UpdateTaxRateInput,
} from "@/features/masters";
import { handleAction, type ActionResult } from "@/platform/action-result";
import { requireUser } from "@/platform/auth/require-user";

import { refreshOnOk } from "@/app/(app)/refresh-on-ok";

export async function createTaxCategoryAction(input: unknown): Promise<ActionResult<{ id: string }>> {
  const { userId } = await requireUser();
  return refreshOnOk(await handleAction(CreateTaxCategoryInput, input, (i) => createTaxCategory(userId, i)));
}

export async function updateTaxCategoryAction(input: unknown): Promise<ActionResult<void>> {
  const { userId } = await requireUser();
  return refreshOnOk(await handleAction(UpdateTaxCategoryInput, input, (i) => updateTaxCategory(userId, i)));
}

export async function setTaxCategorySuspendedAction(input: unknown): Promise<ActionResult<void>> {
  const { userId } = await requireUser();
  return refreshOnOk(await handleAction(SetSuspendedInput, input, (i) => setTaxCategorySuspended(userId, i)));
}

export async function reorderTaxCategoriesAction(ids: unknown): Promise<ActionResult<void>> {
  const { userId } = await requireUser();
  return refreshOnOk(await handleAction(ReorderInput, ids, (i) => reorderTaxCategories(userId, i)));
}

export async function addTaxRateAction(input: unknown): Promise<ActionResult<void>> {
  const { userId } = await requireUser();
  return refreshOnOk(await handleAction(TaxRateInput, input, (i) => addTaxRate(userId, i)));
}

export async function updateTaxRateAction(input: unknown): Promise<ActionResult<void>> {
  const { userId } = await requireUser();
  return refreshOnOk(await handleAction(UpdateTaxRateInput, input, (i) => updateTaxRate(userId, i)));
}

export async function removeTaxRateAction(input: unknown): Promise<ActionResult<void>> {
  const { userId } = await requireUser();
  return refreshOnOk(await handleAction(RemoveTaxRateInput, input, (i) => removeTaxRate(userId, i)));
}
