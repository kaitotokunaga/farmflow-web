"use client";

// 責務: 仕入の明細 1 件のカード。区分の金額計算方式で欄が変わる（SPEC-003 §3.1）。消した明細はグレーにして復元できる。確定した明細は総重量・清算重量・品目を読むだけ（設計 2026-12-11 §4.1）
import { Field } from "@/components/form/field";
import { NativeSelect } from "@/components/ui/native-select";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { cn } from "@/lib/utils";

import type { LinkedSale } from "../server/line-allocations";
import { LinkedSalesLinks } from "./linked-sales-links";

import type { PricingMode } from "../rules/purchase-amounts";

export type TaxMode = "exclusive" | "inclusive";

/** 画面で持つ明細。数量・単価は入力のままの文字列 */
export type LineState = {
  key: string;
  id: string | null;
  categoryId: string;
  specId: string;
  quantity: string;
  grossQuantity: string;
  unitPrice: string;
  unitPriceTaxMode: TaxMode;
  taxCategoryId: string;
  memo: string;
  internalMemo: string;
  /** 付帯の種類 ID → 数量 */
  auxiliaries: Record<string, string>;
  deleted: boolean;
};

export type LineCardCategory = {
  id: string;
  name: string;
  pricingMode: PricingMode;
};

type TextKey = "quantity" | "grossQuantity" | "unitPrice" | "memo" | "internalMemo";

export function PurchaseLineCard({
  no,
  line,
  category,
  specs,
  auxiliaryTypes,
  taxOptions,
  amountText,
  errors,
  readOnly,
  linkedSales,
  fixed,
  onChange,
  onSpecChange,
  onToggleDeleted,
}: {
  no: number;
  line: LineState;
  category: LineCardCategory;
  specs: { id: string; label: string; unitName: string }[];
  auxiliaryTypes: { id: string; name: string; unitName: string }[];
  taxOptions: { id: string; label: string }[];
  amountText: string;
  errors: (field: string) => string[] | undefined;
  readOnly: boolean;
  linkedSales: LinkedSale[];
  /** 保存済みで確定した明細 */
  fixed: boolean;
  onChange: (patch: Partial<LineState>) => void;
  onSpecChange: (specId: string) => void;
  onToggleDeleted: () => void;
}) {
  const disabled = readOnly || line.deleted;
  const locked = disabled || fixed;
  const unit = specs.find((s) => s.id === line.specId)?.unitName;
  const withUnit = (label: string) => (unit ? `${label}(${unit})` : label);
  const id = (field: string) => `${line.key}-${field}`;
  const label = `明細 No.${String(no).padStart(2, "0")}`;

  const change = (key: TextKey, value: string) => onChange({ [key]: value });

  const text = (key: TextKey, caption: string, numeric = true, off = disabled) => (
    <Field id={id(key)} label={caption} errors={errors(key)}>
      <Input
        id={id(key)}
        value={line[key]}
        inputMode={numeric ? "decimal" : undefined}
        className={numeric ? "text-right tabular-nums" : undefined}
        disabled={off}
        aria-invalid={!!errors(key)}
        onChange={(e) => change(key, e.target.value)}
      />
    </Field>
  );

  const quantities =
    category.pricingMode === "standard" ? (
      text("quantity", withUnit("数量"), true, locked)
    ) : (
      <>
        {text("grossQuantity", withUnit("総重量"), true, locked)}
        {text("quantity", withUnit("清算重量"), true, locked)}
      </>
    );

  return (
    <section
      role="group"
      aria-label={label}
      className={cn("flex flex-col gap-4 rounded-xl border bg-card p-4", line.deleted && "bg-muted opacity-60")}
    >
      <div className="flex items-center justify-between">
        <h3 className="flex items-center gap-2 text-sm font-semibold">
          {label}
          {fixed && <Badge variant="outline">確定済み</Badge>}
        </h3>
        {!readOnly && !fixed && (
          <Button type="button" variant="outline" size="sm" onClick={onToggleDeleted}>
            {line.deleted ? "復元" : "削除"}
          </Button>
        )}
      </div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <Field id={id("category")} label="区分">
          <Input id={id("category")} value={category.name} disabled />
        </Field>
        <Field id={id("specId")} label="品目" errors={errors("specId")}>
          <NativeSelect
            id={id("specId")}
            value={line.specId}
            disabled={locked}
            aria-invalid={!!errors("specId")}
            onChange={(e) => onSpecChange(e.target.value)}
          >
            <option value="">（選択）</option>
            {specs.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </NativeSelect>
        </Field>
        {quantities}
        {text("unitPrice", "単価(円)")}
        <Field id={id("taxMode")} label="単価税区分">
          <ToggleGroup
            id={id("taxMode")}
            aria-label="単価税区分"
            variant="outline"
            multiple={false}
            disabled={disabled}
            value={[line.unitPriceTaxMode]}
            onValueChange={(v) => v[0] && onChange({ unitPriceTaxMode: v[0] as TaxMode })}
          >
            <ToggleGroupItem value="exclusive">外税</ToggleGroupItem>
            <ToggleGroupItem value="inclusive">内税</ToggleGroupItem>
          </ToggleGroup>
        </Field>
        <Field id={id("taxCategoryId")} label="税率" errors={errors("taxCategoryId")}>
          <NativeSelect
            id={id("taxCategoryId")}
            value={line.taxCategoryId}
            disabled={disabled}
            aria-invalid={!!errors("taxCategoryId")}
            onChange={(e) => onChange({ taxCategoryId: e.target.value })}
          >
            {taxOptions.map((t) => (
              <option key={t.id} value={t.id}>
                {t.label}
              </option>
            ))}
          </NativeSelect>
        </Field>
      </div>
      <div className="grid grid-cols-1 items-end gap-4 sm:grid-cols-3">
        {text("memo", "メモ", false)}
        {text("internalMemo", "内部メモ", false)}
        <div className="flex h-8 items-center justify-between rounded-lg bg-amount px-3 text-amount-foreground">
          <span className="text-sm">金額</span>
          <span className="font-semibold tabular-nums">{amountText}</span>
        </div>
      </div>
      {linkedSales.length > 0 && (
        <div className="flex flex-col gap-1 border-t border-dashed pt-4">
          <p className="text-sm text-muted-foreground">紐づいている販売（外すのは販売の画面で）</p>
          <LinkedSalesLinks sales={linkedSales} />
        </div>
      )}
      {auxiliaryTypes.length > 0 && (
        <div className="grid grid-cols-1 gap-4 border-t border-dashed pt-4 sm:grid-cols-3">
          {auxiliaryTypes.map((t) => (
            <Field key={t.id} id={id(`aux-${t.id}`)} label={`${t.name}(${t.unitName})`} errors={errors(`aux-${t.id}`)}>
              <Input
                id={id(`aux-${t.id}`)}
                value={line.auxiliaries[t.id] ?? ""}
                inputMode="decimal"
                className="text-right tabular-nums"
                disabled={disabled}
                onChange={(e) => onChange({ auxiliaries: { ...line.auxiliaries, [t.id]: e.target.value } })}
              />
            </Field>
          ))}
        </div>
      )}
    </section>
  );
}
