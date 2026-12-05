"use client";

// 責務: 税率区分の詳細（名称・税率0%・適用中・適用履歴・利用停止）。WinUI 版の消費税の 3 列目
import { useState, useTransition } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { ActionResult } from "@/platform/action-result";

import type { GenerationStatus } from "../rules/generations";
import type { SetSuspendedInput } from "../rules/master-input";
import type { RemoveTaxRateInput, TaxRateInput, UpdateTaxCategoryInput, UpdateTaxRateInput } from "../rules/tax-input";
import { BusyOverlay } from "./busy-overlay";
import { Field } from "./field";
import { GenerationHistory } from "./generation-history";
import { SuspendButton } from "./suspend-button";
import { TaxRateCancelButton } from "./tax-rate-cancel-button";
import { TaxRateDialog } from "./tax-rate-dialog";
import { ZeroRateCheckbox } from "./zero-rate-checkbox";

type Detail = {
  id: string;
  name: string;
  isZeroRate: boolean;
  isSuspended: boolean;
  isSeeded: boolean;
  version: number;
  applied: string;
  rates: {
    id: string;
    ratePercent: string;
    effectiveFrom: string;
    label: string;
    status: GenerationStatus;
    canCancel: boolean;
  }[];
};

/** 新規の世代の税率の初期値（WinUI 版と同じ） */
const NEW_RATE_PERCENT = "10";

export function TaxCategoryDetail({
  detail,
  today,
  update,
  setSuspended,
  addRate,
  updateRate,
  removeRate,
}: {
  detail: Detail;
  today: string;
  update: (input: UpdateTaxCategoryInput) => Promise<ActionResult<void>>;
  setSuspended: (input: SetSuspendedInput) => Promise<ActionResult<void>>;
  addRate: (input: TaxRateInput) => Promise<ActionResult<void>>;
  updateRate: (input: UpdateTaxRateInput) => Promise<ActionResult<void>>;
  removeRate: (input: RemoveTaxRateInput) => Promise<ActionResult<void>>;
}) {
  const [name, setName] = useState(detail.name);
  const [isZeroRate, setIsZeroRate] = useState(detail.isZeroRate);
  const [errors, setErrors] = useState<{ message?: string; name?: string[] }>({});
  const [pending, startTransition] = useTransition();
  const lock = { taxCategoryId: detail.id, categoryVersion: detail.version };

  function submit(e: React.FormEvent) {
    e.preventDefault();
    startTransition(async () => {
      const r = await update({ id: detail.id, version: detail.version, name, isZeroRate });
      if (r.ok) {
        setErrors({});
        toast.success("税率区分を保存しました。");
      } else if (r.error.fieldErrors?.name) setErrors({ name: r.error.fieldErrors.name });
      else setErrors({ message: r.error.message });
    });
  }

  return (
    <div className="flex max-w-xl flex-col gap-6">
      <form onSubmit={submit} className="flex flex-col gap-4">
        <BusyOverlay show={pending} />
        <div className="flex items-center gap-2">
          <h2 className="flex-1 text-base font-semibold">詳細</h2>
          {detail.isSuspended && <span className="text-sm text-destructive">利用停止中</span>}
          <Button type="submit" disabled={pending}>
            保存
          </Button>
        </div>
        {errors.message && (
          <p role="alert" className="text-sm text-destructive">
            {errors.message}
          </p>
        )}
        <Field id="tax-category-name" label="名称" errors={errors.name}>
          <Input id="tax-category-name" value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <ZeroRateCheckbox checked={isZeroRate} disabled={detail.isSeeded} onChange={setIsZeroRate} />
      </form>

      <GenerationHistory
        applied={detail.applied}
        rows={detail.rates}
        addButton={
          !detail.isZeroRate && (
            <TaxRateDialog
              mode="add"
              initial={{ ratePercent: NEW_RATE_PERCENT, effectiveFrom: today }}
              save={(v) => addRate({ ...lock, ...v })}
            />
          )
        }
        actions={(rate) => (
          <>
            <TaxRateDialog
              mode="edit"
              initial={{ ratePercent: rate.ratePercent, effectiveFrom: rate.effectiveFrom }}
              save={(v) => updateRate({ ...lock, id: rate.id, ...v })}
            />
            {rate.canCancel && (
              <TaxRateCancelButton
                categoryName={detail.name}
                label={rate.label}
                effectiveFrom={rate.effectiveFrom}
                cancel={(typed) => removeRate({ ...lock, id: rate.id, ...typed })}
              />
            )}
          </>
        )}
      />

      <div>
        <SuspendButton
          name={detail.name}
          isSuspended={detail.isSuspended}
          onToggle={() => setSuspended({ id: detail.id, version: detail.version, isSuspended: !detail.isSuspended })}
        />
      </div>
    </div>
  );
}
