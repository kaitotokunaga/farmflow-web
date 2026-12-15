"use client";

// 責務: 取引先一覧（全体のカード・絞り込み・表。WinUI PartnerActivityListPage）。表示だけで、読み出しは app のページが行う
import Link from "next/link";
import { useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { ChevronDownIcon, FilterIcon, PencilIcon } from "lucide-react";

import { Field } from "@/components/form/field";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatYen } from "@/core/decimal";

import {
  documentTotalsText,
  isAlertAmount,
  PARTNER_LIST_COPY as COPY,
  purchaseActivityText,
  salesActivityText,
  toPartnerListQuery,
  type PartnerListFilter as Filter,
} from "../rules/partner-activity";
import type { PartnerSummary, PartnerTotals } from "../server/partner-summaries";
import { AmountRow, PartnerCards, partnerSideAmounts } from "./partner-cards";

type Option = { id: string; name: string };

const head = "sticky top-0 z-10 bg-background";
const DEFAULT_FILTER: Filter = { partnerId: null, purchase: "all", sales: "all", q: "" };

/** 2 行目の活動の文（旗のある系統だけ） */
const activityLines = (r: PartnerSummary) =>
  [
    r.isSupplier ? purchaseActivityText(r.purchaseCount, r.payableTargetTotal) : null,
    r.isCustomer ? salesActivityText(r.salesCount, r.receivableTargetTotal) : null,
  ].filter((s): s is string => s !== null);

/** セルの 3 行（旗が無くても 0 円で出す） */
function SideRows({ row, side }: { row: PartnerSummary; side: "purchase" | "sales" }) {
  const a = partnerSideAmounts(row, side);
  const c = COPY.cell[side];
  return (
    <div className="flex flex-col gap-0.5">
      <AmountRow label={c.unconfirmed} value={documentTotalsText(a.ex, a.inc)} alert={isAlertAmount(a.ex, a.inc)} />
      <AmountRow label={c.open} value={formatYen(a.open)} alert={isAlertAmount(a.open)} />
      <AmountRow label={c.leftover} value={formatYen(a.leftover)} alert={isAlertAmount(a.leftover)} />
    </div>
  );
}

function EditLink({ row }: { row: PartnerSummary }) {
  return (
    <Button
      variant="ghost"
      size="icon-sm"
      aria-label={`${row.partnerName} の詳細`}
      render={<Link href={`/partners/${row.partnerId}`} />}
    >
      <PencilIcon />
    </Button>
  );
}

export function PartnerActivityList({
  filter,
  rows,
  totals,
  options,
}: {
  filter: Filter;
  rows: PartnerSummary[];
  totals: PartnerTotals;
  options: Option[];
}) {
  return (
    <div className="flex flex-col gap-4">
      <h2 className="text-base font-semibold">{COPY.title}</h2>
      <PartnerCards totals={totals} copy={COPY} />
      <ListFilter filter={filter} options={options} />
      {/* スマホは取引先ごとのカード、広い画面は表 */}
      <ul aria-label={COPY.title} className="flex flex-col gap-2 md:hidden">
        {rows.length === 0 && <li className="text-center text-sm text-muted-foreground">{COPY.empty}</li>}
        {rows.map((r) => (
          <li key={r.partnerId} className="flex flex-col gap-2 rounded-xl border bg-card p-3 text-sm">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="font-medium break-all">{r.partnerName}</div>
                {activityLines(r).map((s) => (
                  <div key={s} className="text-xs text-muted-foreground tabular-nums">
                    {s}
                  </div>
                ))}
              </div>
              <EditLink row={r} />
            </div>
            {(["purchase", "sales"] as const).map((side) => (
              <div key={side} className="grid grid-cols-[3rem_1fr] gap-2">
                <span className="font-medium">{COPY.columns[side]}</span>
                <SideRows row={r} side={side} />
              </div>
            ))}
          </li>
        ))}
      </ul>
      <div className="hidden max-h-[70svh] overflow-auto rounded-xl border md:block [&>[data-slot=table-container]]:overflow-visible">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className={head}>{COPY.columns.partner}</TableHead>
              <TableHead className={head}>{COPY.columns.purchase}</TableHead>
              <TableHead className={head}>{COPY.columns.sales}</TableHead>
              <TableHead className={`${head} w-16 text-center`}>{COPY.columns.action}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.length === 0 && (
              <TableRow>
                <TableCell colSpan={4} className="text-center text-muted-foreground">
                  {COPY.empty}
                </TableCell>
              </TableRow>
            )}
            {rows.map((r) => (
              <TableRow key={r.partnerId} className="align-top">
                <TableCell className="min-w-40 whitespace-normal">
                  <div>{r.partnerName}</div>
                  {activityLines(r).map((s) => (
                    <div key={s} className="text-xs text-muted-foreground tabular-nums">
                      {s}
                    </div>
                  ))}
                </TableCell>
                <TableCell className="min-w-56">
                  <SideRows row={r} side="purchase" />
                </TableCell>
                <TableCell className="min-w-56">
                  <SideRows row={r} side="sales" />
                </TableCell>
                <TableCell className="text-center">
                  <EditLink row={r} />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}

/** 閉じていても分かるように、既定と違う条件を短く並べる */
function filterLabels(f: Filter, options: Option[]): string[] {
  const c = COPY.filter;
  return [
    f.partnerId ? (options.find((o) => o.id === f.partnerId)?.name ?? c.partner) : null,
    f.purchase === "needs" ? `${c.purchase} ${c.needs}` : null,
    f.sales === "needs" ? `${c.sales} ${c.needs}` : null,
    f.q ? `「${f.q}」` : null,
  ].filter((s): s is string => s !== null);
}

function ListFilter({ filter, options }: { filter: Filter; options: Option[] }) {
  const [open, setOpen] = useState(false);
  const labels = filterLabels(filter, options);
  return (
    <Collapsible open={open} onOpenChange={setOpen} className="rounded-xl border bg-card">
      <div className="flex flex-wrap items-center gap-2 px-4 py-2">
        <CollapsibleTrigger render={<Button variant="ghost" size="sm" />}>
          <FilterIcon />
          {COPY.filter.title}
          <ChevronDownIcon className={open ? "rotate-180" : undefined} />
        </CollapsibleTrigger>
        {labels.length > 0 && <span className="text-sm text-muted-foreground">{labels.join("・")}</span>}
      </div>
      <CollapsibleContent>
        {/* URL が変わったら（適用・戻る）入力を URL の条件に戻す */}
        <FilterForm key={toPartnerListQuery(filter)} filter={filter} options={options} />
      </CollapsibleContent>
    </Collapsible>
  );
}

function FilterForm({ filter, options }: { filter: Filter; options: Option[] }) {
  const router = useRouter();
  const pathname = usePathname();
  const [v, setV] = useState(filter);
  const set = <K extends keyof Filter>(k: K, value: Filter[K]) => setV((p) => ({ ...p, [k]: value }));
  const apply = (f: Filter) => {
    const q = toPartnerListQuery(f);
    router.push(q ? `${pathname}?${q}` : pathname);
  };
  const c = COPY.filter;
  const needsSelect = (k: "purchase" | "sales") => (
    <Field id={`list-${k}`} label={c[k]}>
      <NativeSelect id={`list-${k}`} value={v[k]} onChange={(e) => set(k, e.target.value as Filter[typeof k])}>
        <option value="all">{c.all}</option>
        <option value="needs">{c.needs}</option>
      </NativeSelect>
    </Field>
  );
  return (
    <form
      className="flex flex-col gap-4 border-t px-4 py-4"
      onSubmit={(e) => {
        e.preventDefault();
        apply(v);
      }}
    >
      <div className="grid gap-4 sm:grid-cols-3">
        <Field id="list-partner" label={c.partner}>
          <NativeSelect
            id="list-partner"
            value={v.partnerId ?? ""}
            onChange={(e) => set("partnerId", e.target.value || null)}
          >
            <option value="">{c.all}</option>
            {options.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
          </NativeSelect>
        </Field>
        {needsSelect("purchase")}
        {needsSelect("sales")}
      </div>
      <div className="flex flex-wrap items-end gap-2">
        <div className="min-w-48 flex-1">
          <Field id="list-q" label={c.keyword}>
            <Input
              id="list-q"
              placeholder={c.keywordPlaceholder}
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
            setV(DEFAULT_FILTER);
            apply(DEFAULT_FILTER);
          }}
        >
          {c.clear}
        </Button>
        <Button type="submit">{c.apply}</Button>
      </div>
    </form>
  );
}
