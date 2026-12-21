// 責務: バックアップ画面の Server Action。画面がダンプを受け切って保存を始めたら、その履歴を成功にする。セッション → 入力の検証 → 機能の呼び出し（画面の読み直しは画面がする）
"use server";

import { Id } from "@/core/id";
import { confirmBackup } from "@/features/backup";
import { handleAction, type ActionResult } from "@/platform/action-result";
import { requireUser } from "@/platform/auth/require-user";

export async function confirmBackupAction(id: string): Promise<ActionResult<void>> {
  const { userId } = await requireUser();
  return handleAction(Id, id, (i) => confirmBackup(userId, i));
}
