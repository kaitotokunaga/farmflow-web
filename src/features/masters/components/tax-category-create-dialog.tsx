"use client";

// 責務: 税率区分の新規ダイアログ（WinUI 版「税率区分を追加」）。保存したときだけ作り、作った行を開く
import { useRouter } from "next/navigation";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { ActionResult } from "@/platform/action-result";

import type { CreateTaxCategoryInput } from "../rules/tax-input";
import { Field } from "@/components/form/field";
import { FormDialog } from "./form-dialog";
import { ZeroRateCheckbox } from "./zero-rate-checkbox";

export function TaxCategoryCreateDialog({
  create,
}: {
  create: (input: CreateTaxCategoryInput) => Promise<ActionResult<{ id: string }>>;
}) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [isZeroRate, setIsZeroRate] = useState(false);
  return (
    <FormDialog
      trigger={<Button size="sm" />}
      triggerLabel="新規"
      title="税率区分を追加"
      onOpen={() => {
        setName("");
        setIsZeroRate(false);
      }}
      submit={() => create({ name, isZeroRate })}
      onDone={({ id }) => router.push(`/settings/tax-categories/${id}`)}
    >
      {(errors) => (
        <>
          <Field id="tax-category-create-name" label="名称" errors={errors.fields.name}>
            <Input id="tax-category-create-name" value={name} onChange={(e) => setName(e.target.value)} autoFocus />
          </Field>
          <ZeroRateCheckbox checked={isZeroRate} onChange={setIsZeroRate} />
        </>
      )}
    </FormDialog>
  );
}
