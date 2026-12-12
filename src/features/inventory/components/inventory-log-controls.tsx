"use client";
// 責務: 在庫変化ログの枠（閉じると URL の log* を消す）と、上の絞り込み（選ぶとすぐ URL を書き換える）
import { useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";

import { Field } from "@/components/form/field";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { NativeSelect } from "@/components/ui/native-select";
import { inventoryHref, LOG_PAGE, type InventoryFilter, type InventoryLogQuery } from "../rules/inventory-query";
import type { InventoryFilterOptions, Option } from "../server/inventory-cards";

export function LogDialogFrame({ closeHref, children }: { closeHref: string; children: ReactNode }) {
  const router = useRouter();
  const [open, setOpen] = useState(true);
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (next) return;
        setOpen(false);
        // 戻るで開き直さないように履歴を置き換える
        router.replace(closeHref, { scroll: false });
      }}
    >
      <DialogContent className="flex max-h-[90svh] flex-col sm:max-w-6xl">
        <DialogHeader>
          <DialogTitle>在庫変化ログ</DialogTitle>
        </DialogHeader>
        {children}
      </DialogContent>
    </Dialog>
  );
}

function LogSelect({
  id,
  label,
  value,
  options,
  all = true,
  className,
  onChange,
}: {
  id: string;
  label: string;
  value: string | null;
  options: Option[];
  /** 「すべて」を出すか */
  all?: boolean;
  className?: string;
  onChange: (v: string | null) => void;
}) {
  return (
    <Field id={id} label={label}>
      <NativeSelect
        id={id}
        value={value ?? ""}
        className={className}
        onChange={(e) => onChange(e.target.value || null)}
      >
        {all && <option value="">すべて</option>}
        {options.map((o) => (
          <option key={o.id} value={o.id}>
            {o.name}
          </option>
        ))}
      </NativeSelect>
    </Field>
  );
}

export function LogFilter({
  filter,
  log,
  options,
  customers,
  split,
}: {
  filter: InventoryFilter;
  log: InventoryLogQuery;
  options: InventoryFilterOptions;
  customers: Option[];
  /** 仕入先で分ける区分（仕入先の欄を出す） */
  split: boolean;
}) {
  const router = useRouter();
  const go = (next: Partial<InventoryLogQuery>) =>
    router.push(inventoryHref(filter, { ...log, ...next, limit: LOG_PAGE }), { scroll: false });
  const categoryId = log.categoryId ?? options.items.find((i) => i.id === log.itemId)?.categoryId ?? null;
  const items = options.items.filter((i) => i.categoryId === categoryId);
  const specs = options.specs.filter((s) => s.itemId === log.itemId);
  // 品目の無い区分は選べない（ログは品目が要る）
  const categories = options.categories.filter((c) => options.items.some((i) => i.categoryId === c.id));
  // 区分・品目を替えると、その品目に無い条件（規格・得意先・仕入先）は外す
  const reset = { specId: null, customerId: null, supplierId: null };

  return (
    <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-5">
      {split && (
        <LogSelect
          id="log-supplier"
          label="仕入先"
          value={log.supplierId}
          options={options.logSuppliers}
          onChange={(supplierId) => go({ supplierId })}
        />
      )}
      <LogSelect
        id="log-customer"
        label="得意先"
        value={log.customerId}
        options={customers}
        onChange={(customerId) => go({ customerId })}
      />
      <LogSelect
        id="log-category"
        label="区分"
        value={categoryId}
        options={categories}
        all={false}
        onChange={(id) => {
          const first = options.items.find((i) => i.categoryId === id);
          if (first) go({ ...reset, categoryId: id, itemId: first.id });
        }}
      />
      <LogSelect
        id="log-item"
        label="品目"
        value={log.itemId}
        options={items}
        all={false}
        className="font-semibold"
        onChange={(itemId) => itemId && go({ ...reset, categoryId, itemId })}
      />
      {specs.length > 0 && (
        <LogSelect
          id="log-spec"
          label="規格"
          value={log.specId}
          options={specs}
          onChange={(specId) => go({ specId })}
        />
      )}
    </div>
  );
}
