"use client";

// 責務: 消費税率の世代の追加／編集ダイアログ（WinUI 版「消費税率の世代を追加／編集」）
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { ActionResult } from "@/platform/action-result";

import { Field } from "@/components/form/field";
import { FormDialog } from "./form-dialog";

export type TaxRateValues = { ratePercent: string; effectiveFrom: string };

export function TaxRateDialog({
  mode,
  initial,
  save,
}: {
  mode: "add" | "edit";
  initial: TaxRateValues;
  save: (values: TaxRateValues) => Promise<ActionResult<void>>;
}) {
  const [values, setValues] = useState(initial);
  const id = `tax-rate-${mode}`;
  return (
    <FormDialog
      trigger={<Button size="sm" variant={mode === "add" ? "default" : "outline"} />}
      triggerLabel={mode === "add" ? "追加" : "編集"}
      title={mode === "add" ? "消費税率の世代を追加" : "消費税率の世代を編集"}
      onOpen={() => setValues(initial)}
      submit={() => save(values)}
    >
      {(errors) => (
        <>
          <Field id={`${id}-percent`} label="税率（％）" errors={errors.fields.ratePercent}>
            <Input
              id={`${id}-percent`}
              inputMode="decimal"
              value={values.ratePercent}
              onChange={(e) => setValues({ ...values, ratePercent: e.target.value })}
            />
          </Field>
          <Field id={`${id}-from`} label="適用開始日" errors={errors.fields.effectiveFrom}>
            <Input
              id={`${id}-from`}
              type="date"
              value={values.effectiveFrom}
              onChange={(e) => setValues({ ...values, effectiveFrom: e.target.value })}
            />
          </Field>
        </>
      )}
    </FormDialog>
  );
}
