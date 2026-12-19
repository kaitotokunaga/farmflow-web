// 責務: バックアップの履歴を新しい順に全件読む（設計 §4）
import "server-only";

import { desc } from "drizzle-orm";

import { getDb, type Db } from "@/platform/db/client";
import { backupHistory } from "@/platform/db/schema";

export type BackupHistoryItem = Awaited<ReturnType<typeof listBackupHistory>>[number];

export async function listBackupHistory(db: Db = getDb()) {
  return db
    .select({
      id: backupHistory.id,
      startedAt: backupHistory.startedAt,
      status: backupHistory.status,
      fileName: backupHistory.fileName,
      errorMessage: backupHistory.errorMessage,
    })
    .from(backupHistory)
    .orderBy(desc(backupHistory.startedAt));
}
