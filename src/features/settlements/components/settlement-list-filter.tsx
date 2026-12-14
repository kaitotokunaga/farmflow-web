"use client";
// 責務: 請求／支払の一覧の絞り込み欄（WinUI List の絞り込み条件）。入力は手元に持ち、適用で URL を書き換える（条件の正は URL）
import { useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { ChevronDownIcon, FilterIcon } from "lucide-react";

import { Field } from "@/components/form/field";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { formatDateSlash } from "@/core/date-only";
import { periodPreset } from "@/core/list-query";
import type { DateOnly } from "@/core/primitives";

import type { Side } from "../rules/settlement-close";
import { partnerLabel } from "../rules/settlement-input";
import {
  defaultSettlementListFilter,
  STATUS_OPTIONS,
  toSettlementListQuery,
  type SettlementListFilter as Filter,
  type SettlementStatusFilter,
} from "../rules/settlement-list";

const PRESETS = [
  ["当月", 0],
  ["先月", 1],
  ["先々月", 2],
] as const;

type Partner = { id: string; name: string };

/** 閉じていても分かるように、既定と違う条件を短く並べる */
function filterLabels(side: Side, f: Filter, today: DateOnly, partners: Partner[]): string[] {
  const def = defaultSettlementListFilter(today);
  return [
    f.from !== def.from || f.to !== def.to ? `${formatDateSlash(f.from)}〜${formatDateSlash(f.to)}` : null,
    f.partnerId ? (partners.find((p) => p.id === f.partnerId)?.name ?? partnerLabel(side)) : null,
    f.status ? STATUS_OPTIONS.find((o) => o.value === f.status)!.label : null,
    f.q ? `「${f.q}」` : null,
  ].filter((s): s is string => s !== null);
}

export function SettlementListFilter({
  side,
  today,
  filter,
  partners,
}: {
  side: Side;
  today: DateOnly;
  filter: Filter;
  partners: Partner[];
}) {
  const [open, setOpen] = useState(false);
  const router = useRouter();
  const pathname = usePathname();
  const labels = filterLabels(side, filter, today, partners);
  return (
    <Collapsible open={open} onOpenChange={setOpen} className="rounded-xl border bg-card">
      <div className="flex flex-wrap items-center gap-2 px-4 py-2">
        <CollapsibleTrigger render={<Button variant="ghost" size="sm" />}>
          <FilterIcon />
          絞り込み条件
          <ChevronDownIcon className={open ? "rotate-180" : undefined} />
        </CollapsibleTrigger>
        {labels.length > 0 && <span className="text-sm text-muted-foreground">{labels.join("・")}</span>}
        {/* 閉じたままでも使えるよう見出しの右に置く。押すと適用済みの条件の期間だけを替える（未適用の入力は捨てる） */}
        <div className="ml-auto flex gap-1">
          {PRESETS.map(([label, back]) => (
            <Button
              key={label}
              type="button"
              variant="outline"
              size="sm"
              onClick={() =>
                router.push(
                  `${pathname}?${toSettlementListQuery({ ...filter, ...periodPreset(today, back), page: 1 }, today)}`,
                )
              }
            >
              {label}
            </Button>
          ))}
        </div>
      </div>
      <CollapsibleContent>
        {/* URL が変わったら（適用・戻る）入力を URL の条件に戻す */}
        <FilterForm
          key={toSettlementListQuery(filter, today)}
          side={side}
          today={today}
          filter={filter}
          partners={partners}
        />
      </CollapsibleContent>
    </Collapsible>
  );
}

function FilterForm({
  side,
  today,
  filter,
  partners,
}: {
  side: Side;
  today: DateOnly;
  filter: Filter;
  partners: Partner[];
}) {
  const router = useRouter();
  const pathname = usePathname();
  const [v, setV] = useState(filter);
  const set = <K extends keyof Filter>(k: K, value: Filter[K]) => setV((p) => ({ ...p, [k]: value }));
  const apply = (f: Filter) => router.push(`${pathname}?${toSettlementListQuery({ ...f, page: 1 }, today)}`);
  const partner = partnerLabel(side);

  return (
    <form
      className="flex flex-col gap-4 border-t px-4 py-4"
      onSubmit={(e) => {
        e.preventDefault();
        apply(v);
      }}
    >
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Field id="list-from" label="発行日（開始）">
          <Input id="list-from" type="date" value={v.from} onChange={(e) => set("from", e.target.value)} />
        </Field>
        <Field id="list-to" label="発行日（終了）">
          <Input id="list-to" type="date" value={v.to} onChange={(e) => set("to", e.target.value)} />
        </Field>
        <Field id="list-partner" label={partner}>
          <NativeSelect
            id="list-partner"
            value={v.partnerId ?? ""}
            onChange={(e) => set("partnerId", e.target.value || null)}
          >
            <option value="">すべて</option>
            {partners.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </NativeSelect>
        </Field>
        <Field id="list-status" label="決済ステータス">
          <NativeSelect
            id="list-status"
            value={v.status ?? ""}
            onChange={(e) => set("status", (e.target.value || null) as SettlementStatusFilter | null)}
          >
            {STATUS_OPTIONS.map((o) => (
              <option key={o.label} value={o.value ?? ""}>
                {o.label}
              </option>
            ))}
          </NativeSelect>
        </Field>
      </div>
      <div className="flex flex-wrap items-end gap-2">
        <div className="min-w-48 flex-1">
          <Field id="list-q" label="キーワード">
            <Input
              id="list-q"
              placeholder={`番号・名称・${partner}・メモ`}
              maxLength={100}
              value={v.q}
              onChange={(e) => set("q", e.target.value)}
            />
          </Field>
        </div>
        <Button
          type="button"
          variant="outline"
          onClick={() => {
            // URL が既定のままだと再マウントされないので、未適用の入力もここで戻す
            const def = defaultSettlementListFilter(today);
            setV(def);
            apply(def);
          }}
        >
          条件をクリア
        </Button>
        <Button type="submit">条件を適用</Button>
      </div>
    </form>
  );
}
