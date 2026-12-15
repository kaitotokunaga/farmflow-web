// 責務: 仕入の詳細の Server Action（セッション → 入力の検証 → purchases・masters のユースケース → 画面の読み直し）
"use server";

import { refreshOnOk } from "@/app/(app)/refresh-on-ok";
import type { Overpay } from "@/core/overpay";
import { ConfirmInvoiceInput, confirmInvoiceRegistration } from "@/features/masters";
import { DeletePurchaseInput, deletePurchase, SavePurchaseInput, savePurchase } from "@/features/purchases";
import { handleAction, type ActionResult } from "@/platform/action-result";
import { requireUser } from "@/platform/auth/require-user";

export async function savePurchaseAction(
  input: unknown,
): Promise<ActionResult<{ id: string; documentNumber: string; overpay: Overpay | null }>> {
  const { userId } = await requireUser();
  return refreshOnOk(await handleAction(SavePurchaseInput, input, (i) => savePurchase(userId, i)));
}

export async function deletePurchaseAction(input: unknown): Promise<ActionResult<void>> {
  const { userId } = await requireUser();
  return refreshOnOk(await handleAction(DeletePurchaseInput, input, (i) => deletePurchase(userId, i)));
}

export async function confirmInvoiceAction(input: unknown): Promise<ActionResult<void>> {
  const { userId } = await requireUser();
  return refreshOnOk(await handleAction(ConfirmInvoiceInput, input, (i) => confirmInvoiceRegistration(userId, i)));
}
