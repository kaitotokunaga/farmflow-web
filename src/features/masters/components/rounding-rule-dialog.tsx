"use client";

// 責務: 端数処理の世代の追加／編集ダイアログ（WinUI 版「端数処理の世代を追加／編集」）
import { useState } from "react";

import { NativeSelect } from "@/components/ui/native-select";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { ActionResult } from "@/platform/action-result";

import { ROUNDING_METHOD_LABEL, ROUNDING_METHODS, type RoundingMethod } from "../rules/generations";
import { Field } from "@/components/form/field";
import { FormDialog } from "./form-dialog";

export type RoundingRuleValues = { method: RoundingMethod; effectiveFrom: string };

export function RoundingRuleDialog({
  mode,
  initial,
  save,
}: {
  mode: "add" | "edit";
  initial: RoundingRuleValues;
  save: (values: RoundingRuleValues) => Promise<ActionResult<void>>;
}) {
  const [values, setValues] = useState(initial);
  const id = `rounding-${mode}`;
  return (
    <FormDialog
      trigger={<Button size="sm" variant={mode === "add" ? "default" : "outline"} />}
      triggerLabel={mode === "add" ? "追加" : "編集"}
      title={mode === "add" ? "端数処理の世代を追加" : "端数処理の世代を編集"}
      onOpen={() => setValues(initial)}
      submit={() => save(values)}
    >
      {(errors) => (
        <>
          <Field id={`${id}-method`} label="方法" errors={errors.fields.method}>
            <NativeSelect
              id={`${id}-method`}
              className="w-fit"
              value={values.method}
              onChange={(e) => setValues({ ...values, method: e.target.value as RoundingMethod })}
            >
              {ROUNDING_METHODS.map((m) => (
                <option key={m} value={m}>
                  {ROUNDING_METHOD_LABEL[m]}
                </option>
              ))}
            </NativeSelect>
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
