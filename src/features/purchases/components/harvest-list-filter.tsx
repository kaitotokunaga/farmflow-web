"use client";
// 責務: 収穫一覧の絞り込み欄。入力は手元に持ち、適用で URL を書き換える（条件の正は URL）。仕入一覧の絞り込みと同じ形
import { useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { ChevronDownIcon, FilterIcon } from "lucide-react";

import { Field } from "@/components/form/field";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { formatDateSlash } from "@/core/date-only";
import type { DateOnly } from "@/core/primitives";
import { defaultHarvestFilter, toHarvestQuery, type HarvestListFilter as Filter } from "../rules/harvest-list";
import { periodPreset } from "../rules/purchase-list";

export type SpecOption = { id: string; label: string };
type Category = { id: string; name: string };

const PRESETS = [
  ["当月", 0],
  ["先月", 1],
  ["先々月", 2],
] as const;

/** 閉じていても分かるように、既定と違う条件を短く並べる */
function filterLabels(f: Filter, today: DateOnly, categories: Category[], specs: Record<string, SpecOption[]>) {
  const def = defaultHarvestFilter(today);
  return [
    f.from !== def.from || f.to !== def.to ? `${formatDateSlash(f.from)}〜${formatDateSlash(f.to)}` : null,
    f.categoryId ? (categories.find((c) => c.id === f.categoryId)?.name ?? "区分") : null,
    f.categoryId && f.specId ? (specs[f.categoryId]?.find((s) => s.id === f.specId)?.label ?? "品目") : null,
    f.q ? `「${f.q}」` : null,
  ].filter((s): s is string => s !== null);
}

export function HarvestListFilter({
  today,
  filter,
  categories,
  specs,
}: {
  today: DateOnly;
  filter: Filter;
  categories: Category[];
  specs: Record<string, SpecOption[]>;
}) {
  const [open, setOpen] = useState(false);
  const router = useRouter();
  const pathname = usePathname();
  const labels = filterLabels(filter, today, categories, specs);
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
                  `${pathname}?${toHarvestQuery({ ...filter, ...periodPreset(today, back), page: 1 }, today)}`,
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
          key={toHarvestQuery(filter, today)}
          today={today}
          filter={filter}
          categories={categories}
          specs={specs}
        />
      </CollapsibleContent>
    </Collapsible>
  );
}

function FilterForm({
  today,
  filter,
  categories,
  specs,
}: {
  today: DateOnly;
  filter: Filter;
  categories: Category[];
  specs: Record<string, SpecOption[]>;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const [v, setV] = useState(filter);
  const set = <K extends keyof Filter>(k: K, value: Filter[K]) => setV((p) => ({ ...p, [k]: value }));
  const apply = (f: Filter) => router.push(`${pathname}?${toHarvestQuery({ ...f, page: 1 }, today)}`);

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
        <Field id="list-category" label="区分">
          <NativeSelect
            id="list-category"
            value={v.categoryId ?? ""}
            // 区分を替えたら品目：規格は選び直す
            onChange={(e) => setV((p) => ({ ...p, categoryId: e.target.value || null, specId: null }))}
          >
            <option value="">すべて</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </NativeSelect>
        </Field>
        <Field id="list-spec" label="品目：規格">
          <NativeSelect
            id="list-spec"
            value={v.specId ?? ""}
            disabled={!v.categoryId}
            onChange={(e) => set("specId", e.target.value || null)}
          >
            <option value="">すべて</option>
            {(v.categoryId ? (specs[v.categoryId] ?? []) : []).map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </NativeSelect>
        </Field>
        <Field id="list-q" label="キーワード">
          <Input
            id="list-q"
            placeholder="収穫番号・品目・メモ"
            maxLength={100}
            value={v.q}
            onChange={(e) => set("q", e.target.value)}
          />
        </Field>
      </div>
      <div className="flex justify-end gap-2">
        <Button
          type="button"
          variant="outline"
          onClick={() => {
            // URL が既定のままだと再マウントされないので、未適用の入力もここで戻す
            const def = defaultHarvestFilter(today);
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
