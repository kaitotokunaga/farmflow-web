"use client";

// 責務: まとめて棚卸のページ（区分・品目・キーワードの絞り込み、行ごとの棚卸後の入力、確認、記録）。設計 2026-12-12-inventory-stocktake §5.4
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { BusyOverlay } from "@/components/form/busy-overlay";
import { ConfirmDialog } from "@/components/form/confirm-dialog";
import { Field, FormMessage } from "@/components/form/field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Decimal } from "@/core/decimal";
import type { ActionResult } from "@/platform/action-result";
import { toFormErrors } from "@/platform/errors";

import { toInventoryQuery, type InventoryFilter } from "../rules/inventory-query";
import { quantityLine, stocktakeQuantityLine } from "../rules/inventory-text";
import {
  bulkRecordedToast,
  goneRowsMessage,
  hiddenRowsMessage,
  lastStocktakeText,
  pickBulkRows,
  STOCKTAKE_CONFIRM_FACT,
  STOCKTAKE_CONFIRM_PROMPT,
  STOCKTAKE_RECORD_LABEL,
  STOCKTAKE_STALE_MESSAGE,
  StocktakeRowInput,
  stocktakeKey,
  type BulkDraft,
  type StocktakeKey,
} from "../rules/stocktake";
import type { InventoryFilterOptions } from "../server/inventory-cards";
import type { BulkStocktakeRowView } from "../server/stocktake";
import { FilterSelect } from "./inventory-filter";
import { withUnit, type StocktakeActions } from "./stocktake-dialog";

type Entry = { after: string; aux: Record<string, string> };

const byKey = (rows: BulkStocktakeRowView[]) => Object.fromEntries(rows.map((r) => [r.key, r]));
const filled = (e: Entry) => e.after.trim() !== "" || Object.values(e.aux).some((v) => v.trim() !== "");
/** 数量行。aux は r.aux と同じ並び。行の「現在」はカードと同じ quantityLine、確認は stocktakeQuantityLine（欄の順・0 も出す） */
const lineOf = (r: BulkStocktakeRowView, q: Decimal, aux: Decimal[], format = quantityLine) =>
  format(
    q,
    r.unitName,
    r.aux.map((a, i) => ({ name: a.name, unitName: a.unitName, quantity: aux[i] })),
  );
const beforeLine = (r: BulkStocktakeRowView, format = quantityLine) =>
  lineOf(
    r,
    Decimal.parse(r.quantity),
    r.aux.map((a) => Decimal.parse(a.quantity)),
    format,
  );

/** 品目ごとにまとめる（行は品目の順に並んでくる） */
function byItem(rows: BulkStocktakeRowView[]): BulkStocktakeRowView[][] {
  const groups: BulkStocktakeRowView[][] = [];
  for (const r of rows) {
    const last = groups.at(-1);
    if (last?.[0].itemId === r.itemId) last.push(r);
    else groups.push([r]);
  }
  return groups;
}

export function BulkStocktakePage({
  filter,
  rows,
  options,
  record,
  reread,
}: {
  filter: InventoryFilter;
  rows: BulkStocktakeRowView[];
  options: Pick<InventoryFilterOptions, "categories" | "items">;
  record: StocktakeActions["record"];
  /** 入力のあるキーの行を絞り込みと関係なく読み直す */
  reread: (keys: StocktakeKey[]) => Promise<ActionResult<BulkStocktakeRowView[]>>;
}) {
  const router = useRouter();
  // 絞り込みで隠れた行の入力も記録するため、見たことのある行を持つ。読み直した行（食い違いの後）で上書きする
  const [known, setKnown] = useState(() => byKey(rows));
  const [shown, setShown] = useState(rows);
  if (rows !== shown) {
    setShown(rows);
    setKnown((k) => ({ ...k, ...byKey(rows) }));
  }
  const [entries, setEntries] = useState<Record<string, Entry>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<string>();
  const [confirm, setConfirm] = useState<{
    rows: StocktakeRowInput[];
    lines: { key: string; text: string }[];
  } | null>(null);
  const [pending, startTransition] = useTransition();

  const entryOf = (key: string): Entry => entries[key] ?? { after: "", aux: {} };
  const visible = new Set(rows.map((r) => r.key));
  const hidden = Object.keys(errors)
    .filter((k) => !visible.has(k) && known[k])
    .map((k) => `${known[k].itemName} ${known[k].label}`);

  function startConfirm() {
    const drafts: BulkDraft[] = Object.entries(entries)
      .filter(([key, e]) => known[key] && filled(e))
      .map(([key, e]) => {
        const r = known[key];
        return {
          key: { specId: r.specId, partnerId: r.partnerId },
          itemId: r.itemId,
          before: Decimal.parse(r.quantity),
          after: e.after,
          aux: r.aux.map((a) => ({
            typeId: a.typeId,
            before: Decimal.parse(a.quantity),
            after: e.aux[a.typeId] ?? "",
          })),
        };
      });
    const picked = pickBulkRows(drafts);
    const next = { ...picked.errors };
    const lines: { key: string; text: string }[] = [];
    for (const row of picked.rows) {
      const key = stocktakeKey(row);
      const p = StocktakeRowInput.safeParse(row);
      if (!p.success) {
        next[key] = p.error.issues[0].message;
        continue;
      }
      const r = known[key];
      const after = lineOf(
        r,
        p.data.after,
        p.data.aux.map((a) => a.after),
        stocktakeQuantityLine,
      );
      lines.push({ key, text: `${r.itemName} ${r.label} ${beforeLine(r, stocktakeQuantityLine)} → ${after}` });
    }
    setErrors(next);
    setMessage(undefined);
    if (Object.keys(next).length === 0 && picked.rows.length > 0) setConfirm({ rows: picked.rows, lines });
  }

  function runRecord() {
    const input = confirm!.rows;
    setConfirm(null);
    startTransition(async () => {
      const r = await record({ rows: input });
      if (!r.ok) return setMessage(toFormErrors(r.error).message ?? r.error.message);
      if (r.data.stale.length > 0) {
        // 入力は残し、棚卸前を読み直す（隠れた行も。見えている行は画面の読み直しでも変わる）
        router.refresh();
        const fresh = await reread(input.map((x) => ({ specId: x.specId, partnerId: x.partnerId })));
        if (!fresh.ok) {
          setErrors(Object.fromEntries(r.data.stale.map((k) => [k, STOCKTAKE_STALE_MESSAGE])));
          return setMessage(fresh.error.message);
        }
        // 在庫の行が無くなった（動きが全部消えた）キーは入力を外す
        const got = new Set(fresh.data.map((x) => x.key));
        const gone = r.data.stale.filter((k) => !got.has(k));
        setErrors(Object.fromEntries(r.data.stale.filter((k) => got.has(k)).map((k) => [k, STOCKTAKE_STALE_MESSAGE])));
        if (gone.length > 0) {
          setEntries((m) => Object.fromEntries(Object.entries(m).filter(([k]) => !gone.includes(k))));
          setMessage(goneRowsMessage(gone.map((k) => `${known[k].itemName} ${known[k].label}`)));
        }
        return setKnown((k) => ({ ...k, ...byKey(fresh.data) }));
      }
      toast.success(bulkRecordedToast(r.data.recorded));
      router.push("/inventory");
    });
  }

  return (
    // 下の余白は固定の［確認する］のバーの高さ分（最後の欄が隠れないように）
    <div className="flex flex-col gap-4 pb-16">
      {/* URL が変わったら（適用・戻る）絞り込みの入力を URL の条件に戻す。棚卸後の入力はこの外で持つので消えない */}
      <BulkFilter key={toInventoryQuery(filter, null)} filter={filter} options={options} />
      <FormMessage message={message} />
      {hidden.length > 0 && <FormMessage message={hiddenRowsMessage(hidden)} />}
      {rows.length === 0 ? (
        <p className="py-8 text-center text-sm text-muted-foreground">条件に合う在庫はありません</p>
      ) : (
        <div className="flex flex-col gap-4">
          {byItem(rows).map((group) => (
            <section key={group[0].itemId} className="rounded-xl border bg-card px-4">
              <h2 className="border-b py-3 font-semibold break-all">{group[0].itemName}</h2>
              {group.map((r) => {
                const e = entryOf(r.key);
                const set = (next: Entry) => setEntries((m) => ({ ...m, [r.key]: next }));
                const id = `bulk-${r.key}`;
                return (
                  <div
                    key={r.key}
                    role="group"
                    aria-label={`${r.itemName} ${r.label}`}
                    className="flex flex-col gap-3 border-b py-3 last:border-b-0 sm:flex-row sm:items-start"
                  >
                    <div className="flex flex-col gap-1 sm:w-64">
                      <p className="font-medium break-all">{r.label}</p>
                      <p className="text-sm tabular-nums">現在 {beforeLine(r)}</p>
                      <p className="text-xs text-muted-foreground">{lastStocktakeText(r.lastStocktakeDate)}</p>
                    </div>
                    <div className="grid flex-1 grid-cols-2 gap-3 sm:grid-cols-4">
                      <Field id={`${id}-after`} label={withUnit("棚卸後数量", r.unitName)}>
                        <Input
                          id={`${id}-after`}
                          inputMode="decimal"
                          value={e.after}
                          aria-invalid={!!errors[r.key]}
                          onChange={(ev) => set({ ...e, after: ev.target.value })}
                        />
                      </Field>
                      {r.aux.map((a) => (
                        <Field
                          key={a.typeId}
                          id={`${id}-aux-${a.typeId}`}
                          label={withUnit(`棚卸後${a.name}`, a.unitName)}
                        >
                          <Input
                            id={`${id}-aux-${a.typeId}`}
                            inputMode="decimal"
                            value={e.aux[a.typeId] ?? ""}
                            onChange={(ev) => set({ ...e, aux: { ...e.aux, [a.typeId]: ev.target.value } })}
                          />
                        </Field>
                      ))}
                      {errors[r.key] && <p className="col-span-full text-sm text-destructive">{errors[r.key]}</p>}
                    </div>
                  </div>
                );
              })}
            </section>
          ))}
        </div>
      )}
      <div className="sticky bottom-0 flex justify-end border-t bg-background py-3">
        <Button type="button" disabled={pending || !Object.values(entries).some(filled)} onClick={startConfirm}>
          確認する
        </Button>
      </div>
      <BusyOverlay show={pending} />
      <ConfirmDialog
        open={confirm !== null}
        title="棚卸の記録"
        fact={STOCKTAKE_CONFIRM_FACT}
        prompt={STOCKTAKE_CONFIRM_PROMPT}
        confirmLabel={STOCKTAKE_RECORD_LABEL}
        cancelLabel="キャンセル"
        onConfirm={runRecord}
        onCancel={() => setConfirm(null)}
      >
        <ul className="flex flex-col gap-1 text-sm tabular-nums">
          {confirm?.lines.map((l) => (
            <li key={l.key}>{l.text}</li>
          ))}
        </ul>
      </ConfirmDialog>
    </div>
  );
}

function BulkFilter({
  filter,
  options,
}: {
  filter: InventoryFilter;
  options: Pick<InventoryFilterOptions, "categories" | "items">;
}) {
  const router = useRouter();
  const [v, setV] = useState(filter);
  return (
    <form
      className="grid gap-4 rounded-xl border bg-card p-4 sm:grid-cols-[1fr_1fr_2fr_auto] sm:items-end"
      onSubmit={(e) => {
        e.preventDefault();
        const q = toInventoryQuery({ ...v, mode: "item", supplierId: null, specId: null, status: null }, null);
        router.replace(q ? `/inventory/stocktake?${q}` : "/inventory/stocktake", { scroll: false });
      }}
    >
      <FilterSelect
        id="bulk-category"
        label="区分"
        value={v.categoryId}
        options={options.categories}
        onChange={(categoryId) => setV({ ...v, categoryId, itemId: null })}
      />
      <FilterSelect
        id="bulk-item"
        label="品目"
        value={v.itemId}
        options={options.items.filter((i) => i.categoryId === v.categoryId)}
        disabled={!v.categoryId}
        onChange={(itemId) => setV({ ...v, itemId })}
      />
      <Field id="bulk-q" label="キーワード">
        <Input
          id="bulk-q"
          placeholder="品目・規格・仕入先"
          maxLength={100}
          value={v.q}
          onChange={(e) => setV({ ...v, q: e.target.value })}
        />
      </Field>
      <Button type="submit">適用</Button>
    </form>
  );
}
