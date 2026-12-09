"use client";
// 責務: 仕入先ごとの流れの絞り込み欄（仕入先・品目・期間）。入力は手元に持ち、表示で URL を書き換える（条件の正は URL）
import { useState } from "react";
import { usePathname, useRouter } from "next/navigation";

import { Field } from "@/components/form/field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import type { DateOnly } from "@/core/primitives";
import { periodPreset } from "../rules/purchase-list";
import { toFlowQuery, type SupplierFlowFilter as Filter } from "../rules/supplier-flow";
import type { listFlowChoices } from "../server/supplier-flow";

const PRESETS = [
  ["当月", 0],
  ["先月", 1],
  ["先々月", 2],
] as const;

export type FlowChoices = Awaited<ReturnType<typeof listFlowChoices>>;

export function SupplierFlowFilter(props: { today: DateOnly; filter: Filter; choices: FlowChoices }) {
  // URL が変わったら（表示・戻る）入力を URL の条件に戻す
  return <FilterForm key={toFlowQuery(props.filter)} {...props} />;
}

function FilterForm({ today, filter, choices }: { today: DateOnly; filter: Filter; choices: FlowChoices }) {
  const router = useRouter();
  const pathname = usePathname();
  const [v, setV] = useState(filter);
  const set = <K extends keyof Filter>(k: K, value: Filter[K]) => setV((p) => ({ ...p, [k]: value }));
  const apply = (f: Filter) => router.push(`${pathname}?${toFlowQuery(f)}`);
  const categories = [...new Set(choices.items.map((i) => i.categoryName))];

  return (
    <form
      className="flex flex-col gap-4 rounded-xl border bg-card px-4 py-4"
      onSubmit={(e) => {
        e.preventDefault();
        apply(v);
      }}
    >
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Field id="flow-partner" label="仕入先">
          <NativeSelect
            id="flow-partner"
            value={v.partnerId ?? ""}
            onChange={(e) => set("partnerId", e.target.value || null)}
          >
            <option value="">選んでください</option>
            {choices.partners.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </NativeSelect>
        </Field>
        <Field id="flow-item" label="品目">
          <NativeSelect id="flow-item" value={v.itemId ?? ""} onChange={(e) => set("itemId", e.target.value || null)}>
            <option value="">選んでください</option>
            {categories.map((c) => (
              <optgroup key={c} label={c}>
                {choices.items
                  .filter((i) => i.categoryName === c)
                  .map((i) => (
                    <option key={i.id} value={i.id}>
                      {i.name}
                    </option>
                  ))}
              </optgroup>
            ))}
          </NativeSelect>
        </Field>
        <Field id="flow-from" label="期間（開始）">
          <Input id="flow-from" type="date" value={v.from} onChange={(e) => set("from", e.target.value)} />
        </Field>
        <Field id="flow-to" label="期間（終了）">
          <Input id="flow-to" type="date" value={v.to} onChange={(e) => set("to", e.target.value)} />
        </Field>
      </div>
      <div className="flex flex-wrap justify-end gap-2">
        {/* 期間だけを替えてすぐ表示する（仕入先・品目は今の入力のまま） */}
        {PRESETS.map(([label, back]) => (
          <Button
            key={label}
            type="button"
            variant="outline"
            size="sm"
            onClick={() => apply({ ...v, ...periodPreset(today, back) })}
          >
            {label}
          </Button>
        ))}
        <Button type="submit" size="sm">
          表示
        </Button>
      </div>
    </form>
  );
}
