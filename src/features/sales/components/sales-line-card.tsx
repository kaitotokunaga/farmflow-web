"use client";

// 責務: 販売の明細 1 件のカード（WinUI functional/sales.md「明細項目」の 3 行。重量清算の区分は仕入の紐づけの区画を挟む）。消した明細はグレーにして復元できる
import type { ReactNode } from "react";
import { CircleAlertIcon, CircleCheckIcon } from "lucide-react";

import { Field } from "@/components/form/field";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { cn } from "@/lib/utils";

import type { SalesFormCategory } from "../server/sales-forms";
import type { AllocationRow } from "./allocation-editor";

export type TaxMode = "exclusive" | "inclusive";

/** 画面で持つ明細。数量・単価は入力のままの文字列。空の ID は "" */
export type LineState = {
  key: string;
  id: string | null;
  categoryId: string;
  specId: string;
  quantity: string;
  unitPrice: string;
  unitPriceTaxMode: TaxMode;
  taxCategoryId: string;
  surchargeTypeId: string;
  surchargeUnitPrice: string;
  sourcePartnerId: string;
  memo: string;
  internalMemo: string;
  /** 付帯の種類 ID → 数量 */
  auxiliaries: Record<string, string>;
  /** 紐づける（重量清算の区分だけ意味を持つ）。紐づけないにしても選んだ紐づけは画面に残す */
  allocate: boolean;
  allocations: AllocationRow[];
  deleted: boolean;
};

type TextKey = "quantity" | "unitPrice" | "surchargeUnitPrice" | "memo" | "internalMemo";

export function SalesLineCard({
  no,
  line,
  category,
  categories,
  specs,
  suppliers,
  surchargeTypes,
  auxiliaryTypes,
  taxOptions,
  amountText,
  stock,
  allocation,
  errors,
  readOnly,
  onChange,
  onCategoryChange,
  onSpecChange,
  onSurchargeChange,
  onToggleDeleted,
}: {
  no: number;
  line: LineState;
  category: SalesFormCategory | undefined;
  categories: { id: string; name: string }[];
  specs: { id: string; label: string; unitName: string }[];
  suppliers: { id: string; name: string }[];
  surchargeTypes: { id: string; name: string }[];
  auxiliaryTypes: { id: string; name: string; unitName: string }[];
  taxOptions: { id: string; label: string }[];
  amountText: string;
  /** 在庫見込みのバッジ。在庫を管理しない・仕入先が決まっていないときは null */
  stock: { ok: boolean; text: string } | null;
  /** 重量清算の区分のときの紐づけの区画 */
  allocation: ReactNode;
  errors: (field: string) => string[] | undefined;
  readOnly: boolean;
  onChange: (patch: Partial<LineState>) => void;
  onCategoryChange: (categoryId: string) => void;
  onSpecChange: (specId: string) => void;
  onSurchargeChange: (surchargeTypeId: string) => void;
  onToggleDeleted: () => void;
}) {
  const disabled = readOnly || line.deleted;
  // 確定した仕入の明細への紐づけがある明細は、区分・品目と明細の削除を変えられない（設計 2026-12-11 §4.3）
  const fixedLink = line.allocations.some((a) => a.fixed);
  const unit = specs.find((s) => s.id === line.specId)?.unitName;
  const weight = category?.pricingMode === "weight_settlement";
  const withUnit = (label: string) => (unit ? `${label}(${unit})` : label);
  const id = (field: string) => `${line.key}-${field}`;
  const label = `明細 No.${String(no).padStart(2, "0")}`;
  const showSurcharge = !!category?.allowsSurcharge || line.surchargeTypeId !== "";

  const text = (key: TextKey, caption: string, numeric = true) => (
    <Field id={id(key)} label={caption} errors={errors(key)}>
      <Input
        id={id(key)}
        value={line[key]}
        inputMode={numeric ? "decimal" : undefined}
        className={numeric ? "text-right tabular-nums" : undefined}
        disabled={disabled}
        aria-invalid={!!errors(key)}
        onChange={(e) => onChange({ [key]: e.target.value })}
      />
    </Field>
  );

  return (
    <section
      id={line.id ? `line-${line.id}` : undefined}
      role="group"
      aria-label={label}
      className={cn(
        "flex scroll-mt-24 flex-col gap-4 rounded-xl border bg-card p-4",
        line.deleted && "bg-muted opacity-60",
      )}
    >
      <div className="flex items-center gap-2">
        <h3 className="flex-1 text-sm font-semibold">{label}</h3>
        {stock && !line.deleted && (
          <Badge
            role="status"
            aria-label="在庫見込み"
            variant="outline"
            className={cn(
              "h-auto whitespace-normal",
              !stock.ok && "border-destructive/40 bg-destructive/10 text-destructive",
            )}
          >
            {stock.ok ? <CircleCheckIcon aria-hidden /> : <CircleAlertIcon aria-hidden />}
            {stock.text}
          </Badge>
        )}
        {!readOnly && !fixedLink && (
          <Button type="button" variant="outline" size="sm" onClick={onToggleDeleted}>
            {line.deleted ? "復元" : "削除"}
          </Button>
        )}
      </div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        {/* 仕入先は在庫のキー。重量清算の区分では紐づけの区画の［紐づけない］で選ぶ */}
        {!weight && (
          <Field id={id("sourcePartnerId")} label="仕入先" errors={errors("sourcePartnerId")}>
            <NativeSelect
              id={id("sourcePartnerId")}
              value={line.sourcePartnerId}
              disabled={disabled}
              aria-invalid={!!errors("sourcePartnerId")}
              onChange={(e) => onChange({ sourcePartnerId: e.target.value })}
            >
              <option value="">（選択）</option>
              {suppliers.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </NativeSelect>
          </Field>
        )}
        <Field id={id("categoryId")} label="区分" errors={errors("categoryId")}>
          <NativeSelect
            id={id("categoryId")}
            value={line.categoryId}
            disabled={disabled || fixedLink}
            aria-invalid={!!errors("categoryId")}
            onChange={(e) => onCategoryChange(e.target.value)}
          >
            <option value="">（選択）</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </NativeSelect>
        </Field>
        <Field id={id("specId")} label="品目" errors={errors("specId")}>
          <NativeSelect
            id={id("specId")}
            value={line.specId}
            disabled={disabled || fixedLink}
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
        {text("quantity", withUnit(weight ? "重量" : "数量"))}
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
        {showSurcharge && (
          <>
            <Field id={id("surchargeTypeId")} label="加算区分">
              <NativeSelect
                id={id("surchargeTypeId")}
                value={line.surchargeTypeId}
                disabled={disabled}
                onChange={(e) => onSurchargeChange(e.target.value)}
              >
                <option value="">なし</option>
                {surchargeTypes.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </NativeSelect>
            </Field>
            {line.surchargeTypeId !== "" && text("surchargeUnitPrice", "加算単価(円)")}
          </>
        )}
      </div>
      {weight && allocation}
      <div className="grid grid-cols-1 items-end gap-4 sm:grid-cols-3">
        {text("memo", "メモ", false)}
        {text("internalMemo", "内部メモ", false)}
        <div className="flex h-8 items-center justify-between rounded-lg bg-amount px-3 text-amount-foreground">
          <span className="text-sm">金額</span>
          <span className="font-semibold tabular-nums">{amountText}</span>
        </div>
      </div>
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
