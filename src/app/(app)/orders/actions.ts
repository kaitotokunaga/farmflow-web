// 責務: 受注の Server Action（セッション → 入力の検証 → sales のユースケース → 画面の読み直し）
"use server";

import { refreshOnOk } from "@/app/(app)/refresh-on-ok";
import { DeleteSalesOrderInput, deleteSalesOrder, SaveSalesOrderInput, saveSalesOrder } from "@/features/sales";
import { handleAction, type ActionResult } from "@/platform/action-result";
import { requireUser } from "@/platform/auth/require-user";

export async function saveOrderAction(input: unknown): Promise<ActionResult<{ id: string }>> {
  const { userId } = await requireUser();
  return refreshOnOk(await handleAction(SaveSalesOrderInput, input, (i) => saveSalesOrder(userId, i)));
}

export async function deleteOrderAction(input: unknown): Promise<ActionResult<void>> {
  const { userId } = await requireUser();
  return refreshOnOk(await handleAction(DeleteSalesOrderInput, input, (i) => deleteSalesOrder(userId, i.id)));
}
