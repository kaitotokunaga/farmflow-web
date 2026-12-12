"use client";
// 責務: 在庫のカードの絞り込み欄。入力は手元に持ち、適用で URL を書き換える（条件の正は URL）
import { useState } from "react";
import { useRouter } from "next/navigation";
import { ChevronDownIcon, FilterIcon } from "lucide-react";

import { Field } from "@/components/form/field";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { inventoryHref, toInventoryQuery, type InventoryFilter as Filter } from "../rules/inventory-query";
import { STOCK_STATUS_LABEL, type StockStatus } from "../rules/stock-level";
import type { InventoryFilterOptions, Option } from "../server/inventory-cards";

const appliedCount = (f: Filter) =>
  [f.supplierId, f.categoryId, f.itemId, f.specId, f.status, f.q].filter((v) => v !== null && v !== "").length;

export function InventoryFilter({ filter, options }: { filter: Filter; options: InventoryFilterOptions }) {
  const [open, setOpen] = useState(false);
  const count = appliedCount(filter);
  return (
    <Collapsible open={open} onOpenChange={setOpen} className="rounded-xl border bg-card">
      <div className="flex flex-wrap items-center gap-2 px-4 py-2">
        <CollapsibleTrigger render={<Button variant="ghost" size="sm" />}>
          <FilterIcon />
          絞り込み
          <ChevronDownIcon className={open ? "rotate-180" : undefined} />
        </CollapsibleTrigger>
        {count > 0 && <span className="text-sm text-muted-foreground">{count} 件の条件を適用中</span>}
      </div>
      <CollapsibleContent>
        {/* URL が変わったら（適用・戻る）入力を URL の条件に戻す */}
        <FilterForm key={toInventoryQuery(filter, null)} filter={filter} options={options} />
      </CollapsibleContent>
    </Collapsible>
  );
}

export function FilterSelect({
  id,
  label,
  value,
  options,
  disabled,
  onChange,
}: {
  id: string;
  label: string;
  value: string | null;
  options: Option[];
  disabled?: boolean;
  onChange: (v: string | null) => void;
}) {
  return (
    <Field id={id} label={label}>
      <NativeSelect id={id} value={value ?? ""} disabled={disabled} onChange={(e) => onChange(e.target.value || null)}>
        <option value="">すべて</option>
        {options.map((o) => (
          <option key={o.id} value={o.id}>
            {o.name}
          </option>
        ))}
      </NativeSelect>
    </Field>
  );
}

function FilterForm({ filter, options }: { filter: Filter; options: InventoryFilterOptions }) {
  const router = useRouter();
  const [v, setV] = useState(filter);
  const apply = (f: Filter) => router.push(inventoryHref(f, null), { scroll: false });
  const statuses = Object.entries(STOCK_STATUS_LABEL).map(([id, name]) => ({ id, name }));

  return (
    <form
      className="flex flex-col gap-4 border-t px-4 py-4"
      onSubmit={(e) => {
        e.preventDefault();
        apply(v);
      }}
    >
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <FilterSelect
          id="inventory-supplier"
          label="仕入先"
          value={v.supplierId}
          options={options.suppliers}
          onChange={(supplierId) => setV({ ...v, supplierId })}
        />
        <FilterSelect
          id="inventory-category"
          label="区分"
          value={v.categoryId}
          options={options.categories}
          onChange={(categoryId) => setV({ ...v, categoryId, itemId: null, specId: null })}
        />
        <FilterSelect
          id="inventory-item"
          label="品目"
          value={v.itemId}
          options={options.items.filter((i) => i.categoryId === v.categoryId)}
          disabled={!v.categoryId}
          onChange={(itemId) => setV({ ...v, itemId, specId: null })}
        />
        {v.mode === "spec" && (
          <FilterSelect
            id="inventory-spec"
            label="規格"
            value={v.specId}
            options={options.specs.filter((s) => s.itemId === v.itemId)}
            disabled={!v.itemId}
            onChange={(specId) => setV({ ...v, specId })}
          />
        )}
        <FilterSelect
          id="inventory-status"
          label="在庫ステータス"
          value={v.status}
          options={statuses}
          onChange={(status) => setV({ ...v, status: status as StockStatus | null })}
        />
      </div>
      <div className="flex flex-wrap items-end gap-2">
        <div className="min-w-48 flex-1">
          <Field id="inventory-q" label="キーワード">
            <Input
              id="inventory-q"
              placeholder="品目・規格・仕入先・区分"
              maxLength={100}
              value={v.q}
              onChange={(e) => setV({ ...v, q: e.target.value })}
            />
          </Field>
        </div>
        <Button
          type="button"
          variant="outline"
          onClick={() => {
            // URL が既定のままだと再マウントされないので、未適用の入力もここで戻す
            const cleared: Filter = {
              mode: filter.mode,
              supplierId: null,
              categoryId: null,
              itemId: null,
              specId: null,
              status: null,
              q: "",
            };
            setV(cleared);
            apply(cleared);
          }}
        >
          条件をクリア
        </Button>
        <Button type="submit">適用</Button>
      </div>
    </form>
  );
}
