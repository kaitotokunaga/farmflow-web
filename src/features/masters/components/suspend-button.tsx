"use client";

// 責務: 利用停止／再開のボタン。停止は確認してから、再開はすぐ（WinUI 版と同じ）
import { useState, useTransition } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import type { ActionResult } from "@/platform/action-result";

import { BusyOverlay } from "@/components/form/busy-overlay";
import { ConfirmDialog } from "@/components/form/confirm-dialog";
import { DANGER_BUTTON } from "@/components/form/danger";

export function SuspendButton({
  name,
  isSuspended,
  onToggle,
}: {
  name: string;
  isSuspended: boolean;
  onToggle: () => Promise<ActionResult<void>>;
}) {
  const [confirming, setConfirming] = useState(false);
  const [pending, startTransition] = useTransition();
  const run = () =>
    startTransition(async () => {
      setConfirming(false);
      const r = await onToggle();
      if (!r.ok) toast.error(r.error.message);
    });

  return (
    <>
      <Button
        type="button"
        className={isSuspended ? undefined : DANGER_BUTTON}
        variant={isSuspended ? "outline" : "default"}
        disabled={pending}
        onClick={() => (isSuspended ? run() : setConfirming(true))}
      >
        {isSuspended ? "利用を再開する" : "利用を停止する"}
      </Button>
      <BusyOverlay show={pending} />
      <ConfirmDialog
        open={confirming}
        title="利用停止"
        fact={`「${name}」の利用を停止します。`}
        caption="新規の選択には出なくなります。これまでの記録はそのまま残ります。"
        prompt="この内容で停止しますか？"
        confirmLabel="停止する"
        cancelLabel="キャンセル"
        warning
        onConfirm={run}
        onCancel={() => setConfirming(false)}
      />
    </>
  );
}
