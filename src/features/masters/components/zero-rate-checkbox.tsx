"use client";

// 責務: 「税率0%（消費税率の歴代なし）」のチェック（税率区分の新規と詳細で同じもの）
import { Checkbox } from "@/components/ui/checkbox";

export function ZeroRateCheckbox({
  checked,
  disabled,
  onChange,
}: {
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className="flex items-center gap-2 text-sm">
      <Checkbox checked={checked} disabled={disabled} onCheckedChange={(v) => onChange(v === true)} />
      税率0%（消費税率の歴代なし）
    </label>
  );
}
