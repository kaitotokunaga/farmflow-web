"use client";
// 責務: 販売一覧の絞り込み欄。入力は手元に持ち、適用で URL を書き換える（条件の正は URL）
import { useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { ChevronDownIcon, FilterIcon } from "lucide-react";

import { Field } from "@/components/form/field";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { formatDateSlash } from "@/core/date-only";
import type { DateOnly } from "@/core/primitives";
import { periodPreset } from "@/core/list-query";
import {
  defaultSalesListFilter,
  isSalesFiltered,
  SETTLED_LABEL,
  SHIPPING_LABEL,
  toSalesListQuery,
  type SalesListFilter as Filter,
  type SettledFilter,
  type ShippingStatus,
} from "../rules/sales-list";

const PRESETS = [
  ["当月", 0],
  ["先月", 1],
  ["先々月", 2],
] as const;

type Customer = { id: string; name: string };

/** 閉じていても分かるように、既定と違う条件を短く並べる */
function filterLabels(f: Filter, today: DateOnly, customers: Customer[]): string[] {
  const def = defaultSalesListFilter(today);
  return [
    f.from !== def.from || f.to !== def.to ? `${formatDateSlash(f.from)}〜${formatDateSlash(f.to)}` : null,
    f.customerId ? (customers.find((c) => c.id === f.customerId)?.name ?? "得意先") : null,
    f.shipping ? SHIPPING_LABEL[f.shipping] : null,
    f.settled ? SETTLED_LABEL[f.settled] : null,
    f.unpriced ? "単価未入力" : null,
    f.q ? `「${f.q}」` : null,
  ].filter((s): s is string => s !== null);
}

export function SalesListFilter({
  today,
  filter,
  customers,
}: {
  today: DateOnly;
  filter: Filter;
  customers: Customer[];
}) {
  const [open, setOpen] = useState(false);
  const router = useRouter();
  const pathname = usePathname();
  const labels = isSalesFiltered(filter, today) ? filterLabels(filter, today, customers) : [];
  return (
    <Collapsible open={open} onOpenChange={setOpen} className="rounded-xl border bg-card">
      <div className="flex flex-wrap items-center gap-2 px-4 py-2">
        <CollapsibleTrigger render={<Button variant="ghost" size="sm" />}>
          <FilterIcon />
          絞り込み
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
                  `${pathname}?${toSalesListQuery({ ...filter, ...periodPreset(today, back), page: 1 }, today)}`,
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
        <FilterForm key={toSalesListQuery(filter, today)} today={today} filter={filter} customers={customers} />
      </CollapsibleContent>
    </Collapsible>
  );
}

function FilterForm({ today, filter, customers }: { today: DateOnly; filter: Filter; customers: Customer[] }) {
  const router = useRouter();
  const pathname = usePathname();
  const [v, setV] = useState(filter);
  const set = <K extends keyof Filter>(k: K, value: Filter[K]) => setV((p) => ({ ...p, [k]: value }));
  const apply = (f: Filter) => router.push(`${pathname}?${toSalesListQuery({ ...f, page: 1 }, today)}`);

  return (
    <form
      className="flex flex-col gap-4 border-t px-4 py-4"
      onSubmit={(e) => {
        e.preventDefault();
        apply(v);
      }}
    >
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Field id="list-from" label="期間（開始）">
          <Input id="list-from" type="date" value={v.from} onChange={(e) => set("from", e.target.value)} />
        </Field>
        <Field id="list-to" label="期間（終了）">
          <Input id="list-to" type="date" value={v.to} onChange={(e) => set("to", e.target.value)} />
        </Field>
        <Field id="list-customer" label="得意先">
          <NativeSelect
            id="list-customer"
            value={v.customerId ?? ""}
            onChange={(e) => set("customerId", e.target.value || null)}
          >
            <option value="">すべて</option>
            {customers.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </NativeSelect>
        </Field>
        <Field id="list-shipping" label="出荷ステータス">
          <NativeSelect
            id="list-shipping"
            value={v.shipping ?? ""}
            onChange={(e) => set("shipping", (e.target.value || null) as ShippingStatus | null)}
          >
            <option value="">すべて</option>
            {Object.entries(SHIPPING_LABEL).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </NativeSelect>
        </Field>
        <Field id="list-settled" label="算入ステータス">
          <NativeSelect
            id="list-settled"
            value={v.settled ?? ""}
            onChange={(e) => set("settled", (e.target.value || null) as SettledFilter | null)}
          >
            <option value="">すべて</option>
            {Object.entries(SETTLED_LABEL).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </NativeSelect>
        </Field>
        <Field id="list-q" label="キーワード">
          <Input
            id="list-q"
            placeholder="販売番号・得意先・品目・メモ"
            maxLength={100}
            value={v.q}
            onChange={(e) => set("q", e.target.value)}
          />
        </Field>
        <label className="flex items-center gap-2 text-sm">
          <Checkbox checked={v.unpriced} onCheckedChange={(c) => set("unpriced", c === true)} />
          単価未入力
        </label>
      </div>
      <div className="flex justify-end gap-2">
        <Button
          type="button"
          variant="outline"
          onClick={() => {
            // URL が既定のままだと再マウントされないので、未適用の入力もここで戻す
            const def = { ...defaultSalesListFilter(today), view: filter.view };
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
