"use client";

// 責務: 品目の詳細。区分・名称・単位・メモ・在庫閾値、規格を使わない区分は規定単価・使う区分は規格のカード（区分の旗で出し分け）。保存は品目と規格を 1 回で
import { useState, useTransition } from "react";
import { toast } from "sonner";
import type { z } from "zod";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { ActionResult } from "@/platform/action-result";

import { UpdateItemInput } from "../rules/item-input";
import type { SetSuspendedInput } from "../rules/master-input";
import { NEW_SPEC_NAME } from "../rules/spec-rules";
import { BusyOverlay } from "./busy-overlay";
import { Field } from "./field";
import { SpecCardList, type SpecCardRow } from "./spec-card-list";
import { SuspendButton } from "./suspend-button";

type Detail = {
  id: string;
  name: string;
  categoryId: string;
  unitId: string;
  memo: string | null;
  isSuspended: boolean;
  stockLow: string | null;
  stockMax: string | null;
  version: number;
  basePurchaseUnitPrice: number;
  baseSalesUnitPrice: number;
  specs: {
    id: string;
    name: string;
    purchaseUnitPrice: number;
    salesUnitPrice: number;
    memo: string | null;
    isSuspended: boolean;
    stockLow: string | null;
    stockMax: string | null;
  }[];
  categoryOptions: { id: string; name: string; usesSpecs: boolean; tracksInventory: boolean; isSuspended: boolean }[];
  unitOptions: { id: string; name: string }[];
};

const SELECT_CLASS = "h-9 rounded-lg border border-input bg-background px-2 text-sm";
/** 空欄を 0 にしない（誤りとして見せる） */
const toNumber = (s: string) => (s.trim() === "" ? NaN : Number(s));

export function ItemDetail({
  detail,
  update,
  setSuspended,
  reorderSpecs,
}: {
  detail: Detail;
  update: (input: z.input<typeof UpdateItemInput>) => Promise<ActionResult<void>>;
  setSuspended: (input: SetSuspendedInput) => Promise<ActionResult<void>>;
  reorderSpecs: (input: { itemId: string; ids: string[] }) => Promise<ActionResult<void>>;
}) {
  const [name, setName] = useState(detail.name);
  const [categoryId, setCategoryId] = useState(detail.categoryId);
  const [unitId, setUnitId] = useState(detail.unitId);
  const [memo, setMemo] = useState(detail.memo ?? "");
  const [stockLow, setStockLow] = useState(detail.stockLow ?? "");
  const [stockMax, setStockMax] = useState(detail.stockMax ?? "");
  const [basePurchase, setBasePurchase] = useState(String(detail.basePurchaseUnitPrice));
  const [baseSales, setBaseSales] = useState(String(detail.baseSalesUnitPrice));
  const [specs, setSpecs] = useState<SpecCardRow[]>(() =>
    detail.specs.map((s) => ({
      key: s.id,
      id: s.id,
      name: s.name,
      purchaseUnitPrice: String(s.purchaseUnitPrice),
      salesUnitPrice: String(s.salesUnitPrice),
      memo: s.memo ?? "",
      isSuspended: s.isSuspended,
      stockLow: s.stockLow ?? "",
      stockMax: s.stockMax ?? "",
    })),
  );
  const [errors, setErrors] = useState<Record<string, string[] | undefined>>({});
  const [message, setMessage] = useState<string>();
  const [pending, startTransition] = useTransition();

  const category = detail.categoryOptions.find((c) => c.id === categoryId);
  const usesSpecs = category?.usesSpecs ?? false;
  const tracksInventory = category?.tracksInventory ?? false;

  /** 出していない欄は送らない（サーバーも触らない）。読み込んだ規格は必ず全部送る（送らない規格は消えない代わりに、直せない） */
  function toPayload(): z.input<typeof UpdateItemInput> {
    return {
      id: detail.id,
      version: detail.version,
      name,
      categoryId,
      unitId,
      memo,
      basePurchaseUnitPrice: usesSpecs ? detail.basePurchaseUnitPrice : toNumber(basePurchase),
      baseSalesUnitPrice: usesSpecs ? detail.baseSalesUnitPrice : toNumber(baseSales),
      stockLow: tracksInventory ? stockLow : "",
      stockMax: tracksInventory ? stockMax : "",
      specs: usesSpecs
        ? specs.map((r) => ({
            id: r.id,
            name: r.name,
            purchaseUnitPrice: toNumber(r.purchaseUnitPrice),
            salesUnitPrice: toNumber(r.salesUnitPrice),
            memo: r.memo,
            isSuspended: r.isSuspended,
            stockLow: tracksInventory ? r.stockLow : "",
            stockMax: tracksInventory ? r.stockMax : "",
          }))
        : [],
    };
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const payload = toPayload();
    const parsed = UpdateItemInput.safeParse(payload);
    if (!parsed.success) {
      const found: Record<string, string[]> = {};
      for (const i of parsed.error.issues) (found[i.path.join(".")] ??= []).push(i.message);
      setErrors(found);
      setMessage(undefined);
      return;
    }
    startTransition(async () => {
      const r = await update(payload);
      if (r.ok) {
        setErrors({});
        setMessage(undefined);
        toast.success("品目・規格を保存しました。");
      } else {
        setErrors(r.error.fieldErrors ?? {});
        setMessage(r.error.message);
      }
    });
  }

  function reorder(ids: string[], before: SpecCardRow[]) {
    startTransition(async () => {
      const r = await reorderSpecs({ itemId: detail.id, ids });
      if (!r.ok) {
        toast.error(r.error.message);
        setSpecs(before);
      }
    });
  }

  return (
    <div className="flex max-w-xl flex-col gap-4">
      <form onSubmit={submit} className="flex flex-col gap-4">
        <BusyOverlay show={pending} />
        <div className="flex items-center gap-2">
          <h2 className="flex-1 text-base font-semibold">詳細</h2>
          {detail.isSuspended && <span className="text-sm text-destructive">利用停止中</span>}
          <Button type="submit" disabled={pending}>
            保存
          </Button>
        </div>
        {message && (
          <p role="alert" className="text-sm text-destructive">
            {message}
          </p>
        )}
        <Field id="item-category" label="区分" errors={errors.categoryId}>
          <select
            id="item-category"
            className={SELECT_CLASS}
            value={categoryId}
            onChange={(e) => setCategoryId(e.target.value)}
          >
            {detail.categoryOptions.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </Field>
        <Field id="item-name" label="名称" errors={errors.name}>
          <Input id="item-name" value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field id="item-unit" label="単位" errors={errors.unitId}>
          <select id="item-unit" className={SELECT_CLASS} value={unitId} onChange={(e) => setUnitId(e.target.value)}>
            {detail.unitOptions.map((u) => (
              <option key={u.id} value={u.id}>
                {u.name}
              </option>
            ))}
          </select>
        </Field>
        <Field id="item-memo" label="メモ" errors={errors.memo}>
          <Input id="item-memo" value={memo} onChange={(e) => setMemo(e.target.value)} />
        </Field>

        {tracksInventory && (
          <section aria-label="在庫閾値" className="flex flex-col gap-2 rounded-lg border p-3">
            <h3 className="text-sm font-semibold">在庫閾値</h3>
            <div className="flex gap-2">
              <Field id="item-stock-max" label="上限" errors={errors.stockMax}>
                <Input
                  id="item-stock-max"
                  inputMode="numeric"
                  value={stockMax}
                  onChange={(e) => setStockMax(e.target.value)}
                />
              </Field>
              <Field id="item-stock-low" label="下限" errors={errors.stockLow}>
                <Input
                  id="item-stock-low"
                  inputMode="numeric"
                  value={stockLow}
                  onChange={(e) => setStockLow(e.target.value)}
                />
              </Field>
            </div>
          </section>
        )}

        {usesSpecs ? (
          <SpecCardList
            rows={specs}
            tracksInventory={tracksInventory}
            errors={errors}
            onChange={setSpecs}
            onAdd={() =>
              setSpecs((rows) => [
                ...rows,
                {
                  key: crypto.randomUUID(),
                  name: NEW_SPEC_NAME,
                  purchaseUnitPrice: "0",
                  salesUnitPrice: "0",
                  memo: "",
                  isSuspended: false,
                  stockLow: "",
                  stockMax: "",
                },
              ])
            }
            onReorder={(ids) => reorder(ids, specs)}
          />
        ) : (
          <section aria-label="単価" className="flex flex-col gap-2 rounded-lg border p-3">
            <h3 className="text-sm font-semibold">単価</h3>
            <div className="flex gap-2">
              <Field id="item-base-purchase" label="規定仕入単価" errors={errors.basePurchaseUnitPrice}>
                <Input
                  id="item-base-purchase"
                  inputMode="numeric"
                  value={basePurchase}
                  onChange={(e) => setBasePurchase(e.target.value)}
                />
              </Field>
              <Field id="item-base-sales" label="規定販売単価" errors={errors.baseSalesUnitPrice}>
                <Input
                  id="item-base-sales"
                  inputMode="numeric"
                  value={baseSales}
                  onChange={(e) => setBaseSales(e.target.value)}
                />
              </Field>
            </div>
          </section>
        )}
      </form>

      <div>
        <SuspendButton
          name={detail.name}
          isSuspended={detail.isSuspended}
          onToggle={() => setSuspended({ id: detail.id, version: detail.version, isSuspended: !detail.isSuspended })}
        />
      </div>
    </div>
  );
}
