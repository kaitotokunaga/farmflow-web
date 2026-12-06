"use client";

// 責務: 区分の新規ダイアログ。保存したときだけ作り、作った行を開く（WinUI 版「区分を追加」）
import { useRouter } from "next/navigation";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { ActionResult } from "@/platform/action-result";

import { Field } from "@/components/form/field";
import { FormDialog } from "./form-dialog";

export function ItemCategoryCreateDialog({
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
      title="区分を追加"
      onOpen={() => setName("")}
      submit={() => create({ name })}
      onDone={({ id }) => router.push(`/settings/item-categories/${id}`)}
    >
      {(errors) => (
        <Field id="item-category-create-name" label="名称" errors={errors.fields.name}>
          <Input id="item-category-create-name" value={name} onChange={(e) => setName(e.target.value)} autoFocus />
        </Field>
      )}
    </FormDialog>
  );
}
