"use client";

// 責務: 保存・並べ替え・停止の間、画面全体を覆って入力を止める（WinUI 版 non-functional.md「処理中表示」）
import { Loader2Icon } from "lucide-react";

export function BusyOverlay({ show }: { show: boolean }) {
  if (!show) return null;
  return (
    <div
      role="status"
      aria-label="処理中"
      className="fixed inset-0 z-[100] flex items-center justify-center bg-background/50"
    >
      <Loader2Icon className="size-8 animate-spin text-muted-foreground" />
    </div>
  );
}
