// 責務: 画面が保存を始めたという知らせで、自分の確認待ちの履歴を成功にする（設計 2026-12-22 §3）
import "server-only";

import { and, eq } from "drizzle-orm";

import { getDb, type Db } from "@/platform/db/client";
import { backupHistory } from "@/platform/db/schema";
import { runInTransaction } from "@/platform/tx/run-in-transaction";

import { UNCONFIRMED_MESSAGE } from "../rules/unconfirmed";

/** 当たる行が無くても誤りにしない（二度押し・他人の id・本当の失敗の行は変わらない） */
export async function confirmBackupSaved(db: Db, userId: string, id: string): Promise<void> {
  await runInTransaction(db, userId, (tx) =>
    tx
      .update(backupHistory)
      .set({ status: "succeeded", errorMessage: null })
      .where(
        and(
          eq(backupHistory.id, id),
          eq(backupHistory.createdBy, userId),
          eq(backupHistory.status, "failed"),
          eq(backupHistory.errorMessage, UNCONFIRMED_MESSAGE),
        ),
      ),
  );
}

/** Server Action 向け。app は platform/db を import できない（A2） */
export function confirmBackup(userId: string, id: string) {
  return confirmBackupSaved(getDb(), userId, id);
}
