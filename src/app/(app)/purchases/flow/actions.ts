// 責務: 仕入先ごとの流れの Server Action（セッション → 入力の検証 → 1 明細の清算・振り分け・確定 → 画面の読み直し）
"use server";

import { refreshOnOk } from "@/app/(app)/refresh-on-ok";
import type { Overpay } from "@/core/overpay";
import {
  FixLineInput,
  fixPurchaseLine,
  SettleLineInput,
  settlePurchaseLine,
  SplitLineInput,
  splitPurchaseLine,
  unfixPurchaseLine,
} from "@/features/purchases";
import { handleAction, type ActionResult } from "@/platform/action-result";
import { requireUser } from "@/platform/auth/require-user";

export async function settlePurchaseLineAction(
  input: unknown,
): Promise<ActionResult<{ id: string; version: number; overpay: Overpay | null }>> {
  const { userId } = await requireUser();
  return refreshOnOk(await handleAction(SettleLineInput, input, (i) => settlePurchaseLine(userId, i)));
}

export async function splitPurchaseLineAction(input: unknown): Promise<ActionResult<{ id: string; version: number }>> {
  const { userId } = await requireUser();
  return refreshOnOk(await handleAction(SplitLineInput, input, (i) => splitPurchaseLine(userId, i)));
}

export async function fixLineAction(input: unknown): Promise<ActionResult<{ id: string; version: number }>> {
  const { userId } = await requireUser();
  return refreshOnOk(await handleAction(FixLineInput, input, (i) => fixPurchaseLine(userId, i)));
}

export async function unfixLineAction(input: unknown): Promise<ActionResult<{ id: string; version: number }>> {
  const { userId } = await requireUser();
  return refreshOnOk(await handleAction(FixLineInput, input, (i) => unfixPurchaseLine(userId, i)));
}
