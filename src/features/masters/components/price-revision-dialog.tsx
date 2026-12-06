"use client";

// 責務: 改定の追加／日付とメモの変更のダイアログ（開閉は呼び出し側。列のメニューから開くため）
import { useState, useTransition } from "react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import type { ActionResult } from "@/platform/action-result";
import { NO_FORM_ERRORS, toFormErrors, type FormErrors } from "@/platform/errors";

import { BusyOverlay } from "@/components/form/busy-overlay";
import { Field, FormMessage } from "@/components/form/field";

export type RevisionValues = { effectiveFrom: string; memo: string };

export function PriceRevisionDialog({
  title,
  initial,
  onClose,
  submit,
}: {
  title: string;
  initial: RevisionValues;
  onClose: () => void;
  submit: (values: RevisionValues) => Promise<ActionResult<unknown>>;
}) {
  // 開くたびに呼び出し側が作り直す（key）ので、初期値だけ見ればよい
  const [values, setValues] = useState(initial);
  const [errors, setErrors] = useState<FormErrors>(NO_FORM_ERRORS);
  const [pending, startTransition] = useTransition();

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    startTransition(async () => {
      const r = await submit(values);
      if (r.ok) onClose();
      else setErrors(toFormErrors(r.error));
    });
  }

  return (
    <Dialog open onOpenChange={(next) => !next && onClose()}>
      <DialogContent>
        <form onSubmit={handleSubmit} className="flex flex-col gap-4">
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
          </DialogHeader>
          <FormMessage message={errors.message} />
          <Field id="revision-from" label="改定日" errors={errors.fields.effectiveFrom}>
            <Input
              id="revision-from"
              type="date"
              value={values.effectiveFrom}
              onChange={(e) => setValues({ ...values, effectiveFrom: e.target.value })}
            />
          </Field>
          <Field id="revision-memo" label="メモ" errors={errors.fields.memo}>
            <Input
              id="revision-memo"
              value={values.memo}
              onChange={(e) => setValues({ ...values, memo: e.target.value })}
            />
          </Field>
          <BusyOverlay show={pending} />
          <DialogFooter>
            <Button type="submit" disabled={pending}>
              保存
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
