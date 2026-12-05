"use client";

// 責務: 取引先の詳細。仕入先・得意先、連絡先、メモ、インボイスをその場で直して保存、利用停止／再開（WinUI 版の取引先の詳細と同じ項目）
import { useState, useTransition } from "react";
import type { z } from "zod";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import type { ActionResult } from "@/platform/action-result";

import type { SetSuspendedInput } from "../rules/master-input";

import { splitPhone, splitPostal, type UpdatePartnerInput } from "../rules/partner-input";
import { BusyOverlay } from "./busy-overlay";
import { Field } from "./field";
import { SuspendButton } from "./suspend-button";

type Partner = {
  id: string;
  name: string;
  isSupplier: boolean;
  isCustomer: boolean;
  postalCode: string | null;
  address: string | null;
  phone: string | null;
  memo: string | null;
  hasInvoiceRegistration: boolean;
  invoiceRegistrationNumber: string | null;
  invoiceEffectiveFrom: string | null;
  isSuspended: boolean;
  version: number;
};
type PartnerFormInput = z.input<typeof UpdatePartnerInput>;
type Errors = { message?: string; fields: Record<string, string[] | undefined> };

export function PartnerDetail({
  partner,
  update,
  setSuspended,
}: {
  partner: Partner;
  update: (input: PartnerFormInput) => Promise<ActionResult<void>>;
  setSuspended: (input: SetSuspendedInput) => Promise<ActionResult<void>>;
}) {
  const [postalLeft, postalRight] = splitPostal(partner.postalCode);
  const [phone1, phone2, phone3] = splitPhone(partner.phone);
  const [v, setV] = useState({
    name: partner.name,
    isSupplier: partner.isSupplier,
    isCustomer: partner.isCustomer,
    postalLeft,
    postalRight,
    address: partner.address ?? "",
    phone1,
    phone2,
    phone3,
    memo: partner.memo ?? "",
    hasInvoiceRegistration: partner.hasInvoiceRegistration,
    invoiceDigits: partner.invoiceRegistrationNumber?.slice(1) ?? "",
    invoiceEffectiveFrom: partner.invoiceEffectiveFrom ?? "",
  });
  const [errors, setErrors] = useState<Errors>({ fields: {} });
  const [pending, startTransition] = useTransition();
  const set = <K extends keyof typeof v>(k: K, value: (typeof v)[K]) => setV((p) => ({ ...p, [k]: value }));
  const text = (
    k: "name" | "postalLeft" | "postalRight" | "address" | "phone1" | "phone2" | "phone3" | "invoiceDigits",
  ) => ({
    value: v[k],
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => set(k, e.target.value),
    "aria-invalid": !!errors.fields[k],
  });

  function submit(e: React.FormEvent) {
    e.preventDefault();
    startTransition(async () => {
      const r = await update({ id: partner.id, version: partner.version, ...v });
      if (r.ok) {
        setErrors({ fields: {} });
        toast.success("取引先を保存しました。");
      } else if (r.error.fieldErrors) setErrors({ fields: r.error.fieldErrors });
      else setErrors({ message: r.error.message, fields: {} });
    });
  }

  return (
    <form onSubmit={submit} className="flex max-w-xl flex-col gap-4">
      <BusyOverlay show={pending} />
      <div className="flex items-center gap-2">
        <h2 className="flex-1 text-base font-semibold">詳細</h2>
        {partner.isSuspended && <span className="text-sm text-destructive">利用停止中</span>}
        <Button type="submit" disabled={pending}>
          保存
        </Button>
      </div>
      {errors.message && (
        <p role="alert" className="text-sm text-destructive">
          {errors.message}
        </p>
      )}
      <Field id="partner-name" label="名称" errors={errors.fields.name}>
        <Input id="partner-name" {...text("name")} />
      </Field>
      <div className="flex flex-col gap-2">
        <label className="flex items-center gap-2 text-sm">
          <Checkbox checked={v.isSupplier} onCheckedChange={(c) => set("isSupplier", c === true)} />
          仕入先に使用する
        </label>
        <label className="flex items-center gap-2 text-sm">
          <Checkbox checked={v.isCustomer} onCheckedChange={(c) => set("isCustomer", c === true)} />
          得意先に使用する
        </label>
        {errors.fields.isCustomer?.map((m) => (
          <p key={m} className="text-sm text-destructive">
            {m}
          </p>
        ))}
      </div>
      <Field id="partner-postal-left" label="郵便番号" errors={errors.fields.postalRight}>
        <div className="flex items-center gap-2">
          〒
          <Input id="partner-postal-left" className="w-20" inputMode="numeric" maxLength={3} {...text("postalLeft")} />
          -
          <Input
            aria-label="郵便番号（下4桁）"
            className="w-24"
            inputMode="numeric"
            maxLength={4}
            {...text("postalRight")}
          />
        </div>
      </Field>
      <Field id="partner-address" label="住所" errors={errors.fields.address}>
        <Input id="partner-address" {...text("address")} />
      </Field>
      <Field id="partner-phone1" label="電話番号" errors={errors.fields.phone3}>
        <div className="flex items-center gap-2">
          <Input id="partner-phone1" className="w-24" inputMode="numeric" maxLength={5} {...text("phone1")} />
          -
          <Input
            aria-label="電話番号（2つ目）"
            className="w-24"
            inputMode="numeric"
            maxLength={4}
            {...text("phone2")}
          />
          -
          <Input
            aria-label="電話番号（3つ目）"
            className="w-24"
            inputMode="numeric"
            maxLength={4}
            {...text("phone3")}
          />
        </div>
      </Field>
      <Field id="partner-memo" label="メモ">
        <textarea
          id="partner-memo"
          className="min-h-20 rounded-lg border bg-transparent px-2.5 py-1.5 text-sm"
          value={v.memo}
          onChange={(e) => set("memo", e.target.value)}
        />
      </Field>
      <label className="flex items-center gap-2 text-sm">
        <Checkbox
          checked={v.hasInvoiceRegistration}
          onCheckedChange={(c) => set("hasInvoiceRegistration", c === true)}
        />
        適格請求書発行事業者
      </label>
      {v.hasInvoiceRegistration && (
        <>
          <Field id="partner-invoice-digits" label="登録番号" errors={errors.fields.invoiceDigits}>
            <div className="flex items-center gap-2">
              T
              <Input
                id="partner-invoice-digits"
                className="w-48"
                placeholder="数字13桁"
                inputMode="numeric"
                {...text("invoiceDigits")}
              />
            </div>
          </Field>
          <Field id="partner-invoice-from" label="適用開始日" errors={errors.fields.invoiceEffectiveFrom}>
            <Input
              id="partner-invoice-from"
              type="date"
              className="w-48"
              value={v.invoiceEffectiveFrom}
              onChange={(e) => set("invoiceEffectiveFrom", e.target.value)}
            />
          </Field>
        </>
      )}
      <div>
        <SuspendButton
          name={partner.name}
          isSuspended={partner.isSuspended}
          onToggle={() => setSuspended({ id: partner.id, version: partner.version, isSuspended: !partner.isSuspended })}
        />
      </div>
    </form>
  );
}
