"use client";

// 責務: 消費税率の世代の取り消し。区分名とパーセンテージを打って確かめる（WinUI 版「世代を取り消し」）
import { useState, useTransition } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { ActionResult } from "@/platform/action-result";

import { BusyOverlay } from "@/components/form/busy-overlay";
import { ConfirmDialog } from "@/components/form/confirm-dialog";
import { DANGER_BUTTON } from "@/components/form/danger";
import { Field } from "@/components/form/field";

export function TaxRateCancelButton({
  categoryName,
  label,
  effectiveFrom,
  cancel,
}: {
  categoryName: string;
  /** 画面の率の表示（例: 8%） */
  label: string;
  effectiveFrom: string;
  cancel: (typed: { typedName: string; typedPercent: string }) => Promise<ActionResult<void>>;
}) {
  const [open, setOpen] = useState(false);
  const [typedName, setTypedName] = useState("");
  const [typedPercent, setTypedPercent] = useState("");
  const [error, setError] = useState<string>();
  const [pending, startTransition] = useTransition();

  function show() {
    setTypedName("");
    setTypedPercent("");
    setError(undefined);
    setOpen(true);
  }

  function confirm() {
    startTransition(async () => {
      const r = await cancel({ typedName, typedPercent });
      if (r.ok) setOpen(false);
      else setError(r.error.message);
    });
  }

  return (
    <>
      <Button type="button" size="sm" className={DANGER_BUTTON} onClick={show}>
        取り消し
      </Button>
      <BusyOverlay show={pending} />
      <ConfirmDialog
        open={open}
        title="世代を取り消し"
        fact={`「${categoryName}」の ${label}（${effectiveFrom}〜）を取り消します。取り消すには、税率区分名とパーセンテージを入力してください。`}
        confirmLabel="取り消す"
        cancelLabel="キャンセル"
        irreversible
        onConfirm={confirm}
        onCancel={() => setOpen(false)}
      >
        <div className="flex flex-col gap-3">
          {error && <p className="text-sm text-destructive">{error}</p>}
          <Field id="tax-rate-cancel-name" label="税率区分名">
            <Input id="tax-rate-cancel-name" value={typedName} onChange={(e) => setTypedName(e.target.value)} />
          </Field>
          <Field id="tax-rate-cancel-percent" label="パーセンテージ">
            <Input
              id="tax-rate-cancel-percent"
              placeholder="例: 8"
              value={typedPercent}
              onChange={(e) => setTypedPercent(e.target.value)}
            />
          </Field>
        </div>
      </ConfirmDialog>
    </>
  );
}
