"use client";

// 責務: 取引先の新規ダイアログ。保存したときだけ作り、作った行を開く（WinUI 版「取引先を追加」）
import { useRouter } from "next/navigation";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import type { ActionResult } from "@/platform/action-result";

import { Field } from "@/components/form/field";
import { FormDialog } from "./form-dialog";

export function PartnerCreateDialog({
  create,
}: {
  create: (input: { name: string; isSupplier: boolean; isCustomer: boolean }) => Promise<ActionResult<{ id: string }>>;
}) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [isSupplier, setIsSupplier] = useState(true);
  const [isCustomer, setIsCustomer] = useState(false);
  return (
    <FormDialog
      trigger={<Button size="sm" />}
      triggerLabel="新規"
      title="取引先を追加"
      onOpen={() => {
        setName("");
        setIsSupplier(true);
        setIsCustomer(false);
      }}
      submit={() => create({ name, isSupplier, isCustomer })}
      onDone={({ id }) => router.push(`/settings/partners/${id}`)}
    >
      {(errors) => (
        <>
          <Field id="partner-create-name" label="名称" errors={errors.fields.name}>
            <Input id="partner-create-name" value={name} onChange={(e) => setName(e.target.value)} autoFocus />
          </Field>
          <label className="flex items-center gap-2 text-sm">
            <Checkbox checked={isSupplier} onCheckedChange={(v) => setIsSupplier(v === true)} />
            仕入先に使用する
          </label>
          <label className="flex items-center gap-2 text-sm">
            <Checkbox checked={isCustomer} onCheckedChange={(v) => setIsCustomer(v === true)} />
            得意先に使用する
          </label>
          {errors.fields.isCustomer?.map((m) => (
            <p key={m} className="text-sm text-destructive">
              {m}
            </p>
          ))}
        </>
      )}
    </FormDialog>
  );
}
