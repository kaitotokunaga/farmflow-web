"use client";

// 責務: 組織情報のフォーム。組織名・連絡先・代表氏名・インボイス・振込先をその場で直して保存（WinUI 版の組織情報と同じ項目）
import { useState, useTransition } from "react";
import type { z } from "zod";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import type { ActionResult } from "@/platform/action-result";

import { BANK_ACCOUNT_TYPES, type UpdateCompanyInput } from "../rules/company-input";
import { splitPhone, splitPostal } from "../rules/partner-input";
import { BusyOverlay } from "./busy-overlay";
import { Field } from "./field";

type Profile = {
  organizationName: string;
  postalCode: string | null;
  address: string | null;
  phone: string | null;
  representativeName: string | null;
  hasInvoiceRegistration: boolean;
  invoiceRegistrationNumber: string | null;
  invoiceEffectiveFrom: string | null;
  bankName: string | null;
  bankBranchName: string | null;
  bankAccountType: string | null;
  bankAccountNumber: string | null;
  bankAccountHolder: string | null;
  version: number;
};
type CompanyFormInput = z.input<typeof UpdateCompanyInput>;
type Errors = { message?: string; fields: Record<string, string[] | undefined> };

export function CompanyForm({
  profile,
  update,
}: {
  profile: Profile;
  update: (input: CompanyFormInput) => Promise<ActionResult<void>>;
}) {
  const [postalLeft, postalRight] = splitPostal(profile.postalCode);
  const [phone1, phone2, phone3] = splitPhone(profile.phone);
  const [v, setV] = useState({
    organizationName: profile.organizationName,
    postalLeft,
    postalRight,
    address: profile.address ?? "",
    phone1,
    phone2,
    phone3,
    representativeName: profile.representativeName ?? "",
    hasInvoiceRegistration: profile.hasInvoiceRegistration,
    invoiceDigits: profile.invoiceRegistrationNumber?.slice(1) ?? "",
    invoiceEffectiveFrom: profile.invoiceEffectiveFrom ?? "",
    bankName: profile.bankName ?? "",
    bankBranchName: profile.bankBranchName ?? "",
    bankAccountType: profile.bankAccountType ?? "",
    bankAccountNumber: profile.bankAccountNumber ?? "",
    bankAccountHolder: profile.bankAccountHolder ?? "",
  });
  const [errors, setErrors] = useState<Errors>({ fields: {} });
  const [pending, startTransition] = useTransition();
  const set = <K extends keyof typeof v>(k: K, value: (typeof v)[K]) => setV((p) => ({ ...p, [k]: value }));
  const text = (k: Exclude<keyof typeof v, "hasInvoiceRegistration" | "invoiceEffectiveFrom" | "bankAccountType">) => ({
    value: v[k],
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => set(k, e.target.value),
  });

  function submit(e: React.FormEvent) {
    e.preventDefault();
    startTransition(async () => {
      const r = await update({ version: profile.version, ...v } as CompanyFormInput);
      if (r.ok) {
        setErrors({ fields: {} });
        toast.success("組織情報を保存しました。");
      } else if (r.error.fieldErrors) setErrors({ fields: r.error.fieldErrors });
      else setErrors({ message: r.error.message, fields: {} });
    });
  }

  const rootErrors = [...(errors.fields[""] ?? []), ...(errors.message ? [errors.message] : [])];

  return (
    <form onSubmit={submit} className="flex max-w-xl flex-col gap-4">
      <BusyOverlay show={pending} />
      <div className="flex items-center gap-2">
        <h2 className="flex-1 text-base font-semibold">組織情報</h2>
        <Button type="submit" disabled={pending}>
          保存
        </Button>
      </div>
      {rootErrors.map((m) => (
        <p key={m} role="alert" className="text-sm text-destructive">
          {m}
        </p>
      ))}
      <Field id="company-name" label="組織名">
        <Input id="company-name" {...text("organizationName")} />
      </Field>
      <Field id="company-postal-left" label="郵便番号">
        <div className="flex items-center gap-2">
          〒
          <Input id="company-postal-left" className="w-20" inputMode="numeric" maxLength={3} {...text("postalLeft")} />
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
      <Field id="company-address" label="住所">
        <Input id="company-address" {...text("address")} />
      </Field>
      <Field id="company-phone1" label="電話番号">
        <div className="flex items-center gap-2">
          <Input id="company-phone1" className="w-24" inputMode="numeric" maxLength={5} {...text("phone1")} />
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
      <Field id="company-representative" label="代表氏名">
        <Input id="company-representative" {...text("representativeName")} />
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
          <Field id="company-invoice-digits" label="登録番号" errors={errors.fields.invoiceDigits}>
            <div className="flex items-center gap-2">
              T
              <Input
                id="company-invoice-digits"
                className="w-48"
                placeholder="数字13桁"
                inputMode="numeric"
                {...text("invoiceDigits")}
              />
            </div>
          </Field>
          <Field id="company-invoice-from" label="適用開始日" errors={errors.fields.invoiceEffectiveFrom}>
            <Input
              id="company-invoice-from"
              type="date"
              className="w-48"
              value={v.invoiceEffectiveFrom}
              onChange={(e) => set("invoiceEffectiveFrom", e.target.value)}
            />
          </Field>
        </>
      )}
      <h3 className="pt-2 text-sm font-semibold">振込先情報（請求書に印字）</h3>
      <Field id="company-bank-name" label="銀行名">
        <Input id="company-bank-name" {...text("bankName")} />
      </Field>
      <Field id="company-bank-branch" label="支店名">
        <Input id="company-bank-branch" {...text("bankBranchName")} />
      </Field>
      <Field id="company-bank-type" label="口座種別">
        <select
          id="company-bank-type"
          className="h-8 w-48 rounded-lg border bg-transparent px-2.5 text-sm"
          value={v.bankAccountType}
          onChange={(e) => set("bankAccountType", e.target.value as typeof v.bankAccountType)}
        >
          <option value="">未設定</option>
          {BANK_ACCOUNT_TYPES.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </select>
      </Field>
      <Field id="company-bank-number" label="口座番号">
        <Input id="company-bank-number" {...text("bankAccountNumber")} />
      </Field>
      <Field id="company-bank-holder" label="口座名義">
        <Input id="company-bank-holder" {...text("bankAccountHolder")} />
      </Field>
    </form>
  );
}
