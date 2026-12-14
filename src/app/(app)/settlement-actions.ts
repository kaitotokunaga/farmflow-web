// 責務: 請求／支払の Server Action（セッション → 入力の検証 → settlements のユースケース → 画面の読み直し）
"use server";

import { refreshOnOk } from "@/app/(app)/refresh-on-ok";
import { SetDeliveryStatusInput, setDeliveryStatus } from "@/features/settlements";
import { handleAction, type ActionResult } from "@/platform/action-result";
import { requireUser } from "@/platform/auth/require-user";

export async function setDeliveryStatusAction(input: unknown): Promise<ActionResult<{ version: number }>> {
  const { userId } = await requireUser();
  return refreshOnOk(await handleAction(SetDeliveryStatusInput, input, (i) => setDeliveryStatus(userId, i)));
}
