// 責務: 作業中の確認の Server Action（セッション → 対象の検証 → platform/presence）
"use server";

import { handleAction, type ActionResult } from "@/platform/action-result";
import { requireUser } from "@/platform/auth/require-user";
import { leavePresence, PresenceTarget, touchPresence } from "@/platform/presence/presence";

export async function touchPresenceAction(target: unknown): Promise<ActionResult<{ editedByOthers: boolean }>> {
  const { userId } = await requireUser();
  return handleAction(PresenceTarget, target, (t) => touchPresence(t, userId, new Date()));
}

export async function leavePresenceAction(target: unknown): Promise<ActionResult<void>> {
  const { userId } = await requireUser();
  return handleAction(PresenceTarget, target, (t) => leavePresence(t, userId));
}
