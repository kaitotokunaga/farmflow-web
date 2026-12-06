"use client";

// 責務: 作業中の確認。詳細を開いている間ハートビートを送り、他の人がいれば最初に確かめる（WinUI 版 ADR-0005）
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

import type { ActionResult } from "@/platform/action-result";

import { ConfirmDialog } from "@/components/form/confirm-dialog";

type Target = { targetType: string; targetId: string };

const HEARTBEAT_MS = 60_000; // WinUI 版と同じ 1 分（TTL 3 分）

export function EditPresence({
  target,
  touch,
  leave,
  backHref,
}: {
  target: Target;
  touch: (t: Target) => Promise<ActionResult<{ editedByOthers: boolean }>>;
  leave: (t: Target) => Promise<ActionResult<void>>;
  backHref: string;
}) {
  const router = useRouter();
  const [othersEditing, setOthersEditing] = useState(false);
  const { targetType, targetId } = target;

  useEffect(() => {
    const t = { targetType, targetId };
    let active = true;
    void touch(t).then((r) => active && r.ok && r.data.editedByOthers && setOthersEditing(true));
    const timer = setInterval(() => void touch(t), HEARTBEAT_MS);
    return () => {
      active = false;
      clearInterval(timer);
      void leave(t);
    };
  }, [targetType, targetId, touch, leave]);

  return (
    <ConfirmDialog
      open={othersEditing}
      title="作業中の確認"
      fact="ほかの人（または WinUI 版）が作業中の可能性があります。"
      caption="誰が作業中かは分かりません。現場で確認してください。"
      prompt="このまま続行しますか？"
      confirmLabel="続行"
      cancelLabel="戻る"
      warning
      onConfirm={() => setOthersEditing(false)}
      onCancel={() => {
        setOthersEditing(false);
        router.push(backHref);
      }}
    />
  );
}
