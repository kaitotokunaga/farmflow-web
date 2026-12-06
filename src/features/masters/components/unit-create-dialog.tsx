"use client";

// 責務: 単位の新規ダイアログ。保存したときだけ作り、作った行を開く（WinUI 版「単位を追加」）
import { useRouter } from "next/navigation";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { ActionResult } from "@/platform/action-result";

import { Field } from "@/components/form/field";
import { FormDialog } from "./form-dialog";

export function UnitCreateDialog({
  create,
}: {
  create: (input: { name: string }) => Promise<ActionResult<{ id: string }>>;
}) {
  const router = useRouter();
  const [name, setName] = useState("");
  return (
    <FormDialog
      trigger={<Button size="sm" />}
      triggerLabel="新規"
      title="単位を追加"
      onOpen={() => setName("")}
      submit={() => create({ name })}
      onDone={({ id }) => router.push(`/settings/units/${id}`)}
    >
      {(errors) => (
        <Field id="unit-create-name" label="名称" errors={errors.fields.name}>
          <Input id="unit-create-name" value={name} onChange={(e) => setName(e.target.value)} autoFocus />
        </Field>
      )}
    </FormDialog>
  );
}
