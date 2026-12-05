// 責務: 手動バックアップの実行記録。WinUI 版 BackupHistoryEntry（FarmFlow.Domain/Entities/BackupHistory.cs）
import { EMPTY_GUID } from "../system-partners";
import { defaultDateTime } from "@/core/date-only";
import { BackupHistoryStatus } from "../enums/domain-enums";

export type BackupHistoryEntry = {
  id: string;
  startedAt: Date;
  finishedAt: Date | null;
  status: BackupHistoryStatus;
  filePath: string | null;
  errorMessage: string | null;
  machineId: string;
  schemaMigrationId: string | null;
};

export function createBackupHistoryEntry(init: Partial<BackupHistoryEntry> = {}): BackupHistoryEntry {
  return {
    id: EMPTY_GUID,
    startedAt: defaultDateTime(),
    finishedAt: null,
    status: BackupHistoryStatus.Succeeded,
    filePath: null,
    errorMessage: null,
    machineId: "",
    schemaMigrationId: null,
    ...init,
  };
}
