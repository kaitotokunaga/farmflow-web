// 責務: 仕入の下書きの Server Action（セッション → 入力の検証 → purchases のユースケース → 画面の読み直し）
"use server";

import { z } from "zod";

import { Id } from "@/core/id";
import { refreshOnOk } from "@/app/(app)/refresh-on-ok";
import { deletePurchaseDraft, SavePurchaseDraftInput, savePurchaseDraft } from "@/features/purchases";
import { handleAction, type ActionResult } from "@/platform/action-result";
import { requireUser } from "@/platform/auth/require-user";

export async function savePurchaseDraftAction(input: unknown): Promise<ActionResult<{ id: string }>> {
  const { userId } = await requireUser();
  return refreshOnOk(await handleAction(SavePurchaseDraftInput, input, (i) => savePurchaseDraft(userId, i)));
}

const DeleteDraftInput = z.object({ id: Id });

export async function deletePurchaseDraftAction(input: unknown): Promise<ActionResult<void>> {
  const { userId } = await requireUser();
  return refreshOnOk(await handleAction(DeleteDraftInput, input, (i) => deletePurchaseDraft(userId, i.id)));
}
