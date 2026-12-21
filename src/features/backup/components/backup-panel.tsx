"use client";

// 責務: 設定 › バックアップ。ダンプを受け切ってから保存し、履歴を新しい順に出す（設計 §5）
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";

import { BusyOverlay } from "@/components/form/busy-overlay";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { ActionResult } from "@/platform/action-result";

import { isCompleteDump } from "../rules/complete-dump";
import { historyRow } from "../rules/history-row";
import type { BackupHistoryItem } from "../server/history";

/** 受け切れたらファイル名と履歴の id（ヘッダが無ければ null）、ログイン切れは "login"、それ以外は null（保存しない） */
async function download(): Promise<{ name: string; id: string | null } | "login" | null> {
  // 送られたログイン画面の HTML を .dump として保存しないよう、リダイレクトを追わない
  const res = await fetch("/settings/backup/download", { method: "POST", redirect: "manual" });
  if (res.type === "opaqueredirect" || res.status === 401) return "login";
  const name = /filename="([^"]+)"/.exec(res.headers.get("content-disposition") ?? "")?.[1];
  if (res.status !== 200 || !res.headers.get("content-type")?.startsWith("application/json") || !name) return null;
  const blob = await res.blob();
  // 途中で失敗したダンプは JSON を閉じずに終わるので、読めなければ保存しない
  if (!isCompleteDump(await blob.text())) return null;
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  // すぐ解放すると、ブラウザによっては保存が始まる前に消える
  setTimeout(() => URL.revokeObjectURL(url), 40_000);
  return { name, id: res.headers.get("x-backup-id") };
}

export function BackupPanel({
  rows,
  confirm,
}: {
  rows: BackupHistoryItem[];
  confirm: (id: string) => Promise<ActionResult<void>>;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  async function save() {
    setBusy(true);
    try {
      const result = await download().catch(() => null);
      if (result === "login") {
        router.push("/login");
        return;
      }
      if (result === null) toast.error("失敗しました。");
      else {
        // 保存を始めたあとに履歴を成功にする。知らせられなければ履歴は失敗のまま（ファイルは手元にある）
        const confirmed = result.id !== null && (await confirm(result.id).catch(() => null))?.ok === true;
        if (confirmed) toast.success("保存しました。", { description: result.name });
        else toast.warning("保存しましたが、履歴に記録できませんでした。", { description: result.name });
      }
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex max-w-xl flex-col gap-4">
      <BusyOverlay show={busy} label="バックアップしています…" />
      <h2 className="text-base font-semibold">バックアップ</h2>
      <p className="text-sm text-muted-foreground">
        業務データ一式をダンプファイル（.dump、中身は JSON）としてダウンロードします。復元はアプリからは行いません。
      </p>
      <div>
        <Button onClick={save} disabled={busy}>
          バックアップを保存
        </Button>
      </div>
      <h3 className="pt-2 text-sm font-semibold">バックアップ履歴</h3>
      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">まだ履歴はありません。</p>
      ) : (
        <ul aria-label="バックアップ履歴" className="flex flex-col overflow-hidden rounded-lg border">
          {rows.map((h) => {
            const row = historyRow(h);
            return (
              <li key={h.id} className="flex items-center gap-3 border-b px-3 py-2 last:border-b-0">
                <Badge variant={h.status === "succeeded" ? "outline" : "destructive"}>{row.status}</Badge>
                <div className="min-w-0 flex-1">
                  <p className="text-sm">{row.title}</p>
                  <p className="text-xs break-all text-muted-foreground">{row.subtitle}</p>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
