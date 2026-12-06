"use client";

// 責務: 単位の詳細。名称をその場で直して保存、利用停止／再開（WinUI 版の単位の詳細と同じ項目）
import { useState, useTransition } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

import type { ActionResult } from "@/platform/action-result";
import { NO_FORM_ERRORS, toFormErrors, type FormErrors } from "@/platform/errors";

import type { SetSuspendedInput } from "../rules/master-input";
import type { UpdateUnitInput } from "../rules/unit-input";
import { BusyOverlay } from "@/components/form/busy-overlay";
import { Field, FormMessage } from "@/components/form/field";
import { SuspendButton } from "./suspend-button";

type Unit = { id: string; name: string; isSuspended: boolean; version: number };

export function UnitDetailForm({
  unit,
  update,
  setSuspended,
}: {
  unit: Unit;
  update: (input: UpdateUnitInput) => Promise<ActionResult<void>>;
  setSuspended: (input: SetSuspendedInput) => Promise<ActionResult<void>>;
}) {
  const [name, setName] = useState(unit.name);
  const [errors, setErrors] = useState<FormErrors>(NO_FORM_ERRORS);
  const [pending, startTransition] = useTransition();

  function submit(e: React.FormEvent) {
    e.preventDefault();
    startTransition(async () => {
      const r = await update({ id: unit.id, version: unit.version, name });
      if (r.ok) {
        setErrors(NO_FORM_ERRORS);
        toast.success("単位を保存しました。");
      } else setErrors(toFormErrors(r.error));
    });
  }

  return (
    <form onSubmit={submit} className="flex max-w-xl flex-col gap-4">
      <BusyOverlay show={pending} />
      <div className="flex items-center gap-2">
        <h2 className="flex-1 text-base font-semibold">詳細</h2>
        {unit.isSuspended && <span className="text-sm text-destructive">利用停止中</span>}
        <Button type="submit" disabled={pending}>
          保存
        </Button>
      </div>
      <FormMessage message={errors.message} />
      <Field id="unit-name" label="名称" errors={errors.fields.name}>
        <Input
          id="unit-name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          aria-invalid={!!errors.fields.name}
        />
      </Field>
      <div>
        <SuspendButton
          name={unit.name}
          isSuspended={unit.isSuspended}
          onToggle={() => setSuspended({ id: unit.id, version: unit.version, isSuspended: !unit.isSuspended })}
        />
      </div>
    </form>
  );
}
