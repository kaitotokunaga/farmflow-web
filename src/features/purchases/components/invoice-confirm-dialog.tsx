"use client";

// 責務: 仕入先のインボイス登録の確認。登録番号（T＋数字 13 桁）と適用開始日を、その場で取引先に保存する（SPEC-003 §3 の 8）
import { useState, useTransition } from "react";

import { BusyOverlay } from "@/components/form/busy-overlay";
import { Field, FormMessage } from "@/components/form/field";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import type { ActionResult } from "@/platform/action-result";
import { NO_FORM_ERRORS, toFormErrors, type FormErrors } from "@/platform/errors";

export type ConfirmInvoiceValues = { partnerId: string; version: number; digits: string; effectiveFrom: string };

export function InvoiceConfirmDialog({
  partner,
  confirm,
  onDone,
}: {
  partner: { id: string; version: number };
  confirm: (input: ConfirmInvoiceValues) => Promise<ActionResult<void>>;
  onDone: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [digits, setDigits] = useState("");
  const [effectiveFrom, setEffectiveFrom] = useState("");
  const [errors, setErrors] = useState<FormErrors>(NO_FORM_ERRORS);
  const [pending, startTransition] = useTransition();

  function changeOpen(next: boolean) {
    setDigits("");
    setEffectiveFrom("");
    setErrors(NO_FORM_ERRORS);
    setOpen(next);
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    startTransition(async () => {
      const r = await confirm({ partnerId: partner.id, version: partner.version, digits, effectiveFrom });
      if (r.ok) {
        setOpen(false);
        onDone();
      } else setErrors(toFormErrors(r.error));
    });
  }

  return (
    <Dialog open={open} onOpenChange={changeOpen}>
      <DialogTrigger render={<Button type="button" size="sm" variant="outline" />}>インボイス登録を確認</DialogTrigger>
      <DialogContent>
        <form onSubmit={submit} className="flex flex-col gap-4">
          <DialogHeader>
            <DialogTitle>インボイス登録を確認</DialogTitle>
          </DialogHeader>
          <FormMessage message={errors.message} />
          <Field id="invoice-digits" label="登録番号" errors={errors.fields.digits}>
            <div className="flex items-center gap-2">
              T
              <Input
                id="invoice-digits"
                className="w-48"
                placeholder="数字13桁"
                inputMode="numeric"
                value={digits}
                onChange={(e) => setDigits(e.target.value)}
              />
            </div>
          </Field>
          <Field id="invoice-from" label="適用開始日" errors={errors.fields.effectiveFrom}>
            <Input
              id="invoice-from"
              type="date"
              className="w-48"
              value={effectiveFrom}
              onChange={(e) => setEffectiveFrom(e.target.value)}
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
