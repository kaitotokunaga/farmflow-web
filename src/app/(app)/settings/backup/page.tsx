// 責務: 設定 › バックアップ（ダンプの保存と履歴）
import { BackupPanel, listBackupHistory } from "@/features/backup";
import { requireUser } from "@/platform/auth/require-user";

export default async function BackupPage() {
  await requireUser();
  return <BackupPanel rows={await listBackupHistory()} />;
}
