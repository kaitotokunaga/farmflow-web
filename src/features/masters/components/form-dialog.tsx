"use client";

// 責務: 入力のダイアログの枠（新規・世代の追加／編集）。保存を押したときだけ送り、誤りはダイアログの中に出す
import { useState, useTransition, type ReactElement, type ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import type { ActionResult } from "@/platform/action-result";

import { BusyOverlay } from "./busy-overlay";

export type FormErrors = { message?: string; fields: Record<string, string[] | undefined> };
const NO_ERRORS: FormErrors = { fields: {} };

export function FormDialog<T>({
  trigger,
  triggerLabel,
  title,
  submit,
  onDone,
  onOpen,
  children,
}: {
  trigger: ReactElement;
  triggerLabel: string;
  title: string;
  submit: () => Promise<ActionResult<T>>;
  onDone?: (data: T) => void;
  /** 開くたびに欄を初期値に戻す */
  onOpen?: () => void;
  children: (errors: FormErrors) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [errors, setErrors] = useState<FormErrors>(NO_ERRORS);
  const [pending, startTransition] = useTransition();

  function changeOpen(next: boolean) {
    if (next) onOpen?.();
    setErrors(NO_ERRORS);
    setOpen(next);
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    startTransition(async () => {
      const r = await submit();
      if (r.ok) {
        setOpen(false);
        onDone?.(r.data);
      } else if (r.error.fieldErrors) setErrors({ fields: r.error.fieldErrors });
      else setErrors({ message: r.error.message, fields: {} });
    });
  }

  return (
    <Dialog open={open} onOpenChange={changeOpen}>
      <DialogTrigger render={trigger}>{triggerLabel}</DialogTrigger>
      <DialogContent>
        <form onSubmit={handleSubmit} className="flex flex-col gap-4">
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
          </DialogHeader>
          {errors.message && <p className="text-sm text-destructive">{errors.message}</p>}
          {children(errors)}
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
