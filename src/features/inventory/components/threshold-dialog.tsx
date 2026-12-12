"use client";

// 責務: カードの［閾値を変更］。品目単位は品目、品目×規格は規格の閾値。検証は server（両方必須・下限 ≤ 上限）。設計 2026-12-12-inventory-stocktake §5.3
import { useState, useTransition } from "react";

import { BusyOverlay } from "@/components/form/busy-overlay";
import { Field, FormMessage } from "@/components/form/field";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Decimal } from "@/core/decimal";
import { NO_FORM_ERRORS, toFormErrors, type FormErrors } from "@/platform/errors";

import { THRESHOLD_DIALOG_TITLE, THRESHOLD_LOW_LABEL, THRESHOLD_MAX_LABEL } from "../rules/stocktake";
import type { StocktakeActions } from "./stocktake-dialog";

/** 欄の初期値（DB の 15.0000 を 15 に） */
const trim = (v: string | null) => (v === null ? "" : Decimal.parse(v).toKey());

export function ThresholdButton({
  target,
  id,
  version,
  low,
  max,
  unitName,
  setThreshold,
}: {
  target: "item" | "spec";
  id: string;
  version: number;
  low: string | null;
  max: string | null;
  unitName: string;
  setThreshold: StocktakeActions["setThreshold"];
}) {
  const [open, setOpen] = useState(false);
  const [values, setValues] = useState({ stockMax: "", stockLow: "" });
  const [errors, setErrors] = useState<FormErrors>(NO_FORM_ERRORS);
  const [pending, startTransition] = useTransition();

  function changeOpen(next: boolean) {
    if (next) setValues({ stockMax: trim(max), stockLow: trim(low) });
    setErrors(NO_FORM_ERRORS);
    setOpen(next);
  }

  function save(e: React.FormEvent) {
    e.preventDefault();
    startTransition(async () => {
      const r = await setThreshold({ target, id, version, ...values });
      if (r.ok) setOpen(false);
      else setErrors(toFormErrors(r.error));
    });
  }

  const field = (key: "stockMax" | "stockLow", label: string) => (
    <Field id={`threshold-${key}`} label={label} errors={errors.fields[key]}>
      <div className="flex items-center gap-2">
        <Input
          id={`threshold-${key}`}
          inputMode="decimal"
          value={values[key]}
          onChange={(e) => setValues((v) => ({ ...v, [key]: e.target.value }))}
        />
        <span className="text-sm text-muted-foreground">{unitName}</span>
      </div>
    </Field>
  );

  return (
    <Dialog open={open} onOpenChange={changeOpen}>
      <Button type="button" size="sm" variant="outline" onClick={() => changeOpen(true)}>
        {THRESHOLD_DIALOG_TITLE}
      </Button>
      <DialogContent>
        <form onSubmit={save} className="flex flex-col gap-4">
          <DialogHeader>
            <DialogTitle>{THRESHOLD_DIALOG_TITLE}</DialogTitle>
          </DialogHeader>
          <FormMessage message={errors.message} />
          {field("stockMax", THRESHOLD_MAX_LABEL)}
          {field("stockLow", THRESHOLD_LOW_LABEL)}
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
