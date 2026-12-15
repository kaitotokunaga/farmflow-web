"use client";

// 責務: 取引先詳細（カード・ログの絞り込み・ログ・ページ送り。WinUI PartnerActivityDetailPage）。表示だけで、読み出しは app のページが行う。
//       入出金の行と［返金］／［返還］は URL（?entry=・?refund=）へのリンク。ダイアログはその URL を見て開く
import Link from "next/link";
import { useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { ChevronDownIcon, FilterIcon } from "lucide-react";

import { Field } from "@/components/form/field";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDateSlash } from "@/core/date-only";
import { cn } from "@/lib/utils";

import {
  LOG_KIND_LABEL,
  PARTNER_DETAIL_COPY as COPY,
  PARTNER_LOG_KINDS,
  toPartnerLogQuery,
  type PartnerLogFilter as Filter,
  type PartnerLogKind,
} from "../rules/partner-activity";
import type { PartnerLogRow } from "../server/partner-logs";
import type { PartnerSummary } from "../server/partner-summaries";
import { PartnerCards } from "./partner-cards";

const head = "sticky top-0 z-10 bg-background";
// 入出金の行は行全体を押せる（種別のリンクを行いっぱいに広げる）。番号のリンクはその上に出す
const rowLink = "after:absolute after:inset-0 after:content-['']";
const above = "relative z-10";
const AMOUNT_COLUMN = 5;
const DEFAULT_FILTER: Filter = { kinds: [...PARTNER_LOG_KINDS], from: null, to: null, page: 1 };

function Detail({ row }: { row: PartnerLogRow }) {
  if (row.detail.length === 0) return <>{COPY.none}</>;
  return (
    <div className="flex flex-col gap-1">
      {row.detail.map((d, i) => (
        <div key={i}>
          <div>{d.title}</div>
          {d.caption && <div className="text-xs text-muted-foreground">{d.caption}</div>}
        </div>
      ))}
    </div>
  );
}

function NumberCell({ row }: { row: PartnerLogRow }) {
  if (!row.number) return null;
  return row.href ? (
    <Link href={row.href} className={cn(above, "underline-offset-4 hover:underline")}>
      {row.number}
    </Link>
  ) : (
    <>{row.number}</>
  );
}

export function PartnerActivityDetail({
  summary,
  filter,
  logs,
  hasNext,
}: {
  summary: PartnerSummary;
  filter: Filter;
  logs: PartnerLogRow[];
  hasNext: boolean;
}) {
  const base = `/partners/${summary.partnerId}`;
  const url = (q: string) => (q ? `${base}?${q}` : base);
  const page = (n: number) => url(toPartnerLogQuery({ ...filter, page: n }));
  const entry = (id: string) => url(toPartnerLogQuery(filter, { entry: id }));
  const refundButton = (side: "receivable" | "payable", balance: number, label: string) =>
    balance > 0 ? (
      <Button
        variant="outline"
        size="sm"
        render={<Link href={url(toPartnerLogQuery(filter, { refund: side }))} scroll={false} />}
      >
        {label}
      </Button>
    ) : (
      <Button variant="outline" size="sm" disabled>
        {label}
      </Button>
    );
  const kindCell = (r: PartnerLogRow) =>
    r.cashEntryId ? (
      <Link href={entry(r.cashEntryId)} scroll={false} className={rowLink}>
        {r.title}
      </Link>
    ) : (
      r.title
    );

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-2">
        <h2 className="flex-1 text-base font-semibold break-all">{summary.partnerName}</h2>
        <Button variant="outline" size="sm" render={<Link href="/partners" />}>
          {COPY.backLabel}
        </Button>
      </div>
      <PartnerCards
        totals={summary}
        copy={COPY}
        purchaseAction={refundButton("payable", summary.prepaidBalance, COPY.returnButton)}
        salesAction={refundButton("receivable", summary.depositBalance, COPY.refundButton)}
      />
      <LogFilter filter={filter} base={base} />
      {/* スマホは行ごとのカード、広い画面は表 */}
      <ul aria-label="ログ" className="flex flex-col gap-2 md:hidden">
        {logs.length === 0 && <li className="text-center text-sm text-muted-foreground">{COPY.empty}</li>}
        {logs.map((r) => (
          <li
            key={`${r.kind}-${r.id}`}
            className={cn(
              "relative flex flex-col gap-1 rounded-xl border bg-card p-3 text-sm",
              r.cashEntryId && "hover:bg-muted",
              r.cancelled && "opacity-45",
            )}
          >
            <div className="flex flex-wrap items-baseline gap-x-3">
              <span className="tabular-nums">{formatDateSlash(r.date)}</span>
              <span className="font-medium">{kindCell(r)}</span>
              <span className="ml-auto tabular-nums">{r.amountText}</span>
            </div>
            <div className="flex flex-wrap gap-x-3 text-muted-foreground">
              <span className="tabular-nums">
                <NumberCell row={r} />
              </span>
              {r.kind === "purchase" && <span className="tabular-nums">{r.deliveryDate}</span>}
              {r.memo && <span className="break-all">{r.memo}</span>}
            </div>
            {r.detail.length > 0 && <Detail row={r} />}
          </li>
        ))}
      </ul>
      <div className="hidden max-h-[70svh] overflow-auto rounded-xl border md:block [&>[data-slot=table-container]]:overflow-visible">
        <Table>
          <TableHeader>
            <TableRow>
              {COPY.columns.map((c, i) => (
                <TableHead key={c} className={cn(head, i === AMOUNT_COLUMN && "text-right")}>
                  {c}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {logs.length === 0 && (
              <TableRow>
                <TableCell colSpan={COPY.columns.length} className="text-center text-muted-foreground">
                  {COPY.empty}
                </TableCell>
              </TableRow>
            )}
            {logs.map((r) => (
              <TableRow
                key={`${r.kind}-${r.id}`}
                className={cn("relative align-top", r.cashEntryId && "cursor-pointer", r.cancelled && "opacity-45")}
              >
                <TableCell className="tabular-nums">{formatDateSlash(r.date)}</TableCell>
                <TableCell>{kindCell(r)}</TableCell>
                <TableCell className="tabular-nums">
                  <NumberCell row={r} />
                </TableCell>
                <TableCell className="tabular-nums">{r.deliveryDate}</TableCell>
                <TableCell className="min-w-40 whitespace-normal">
                  <Detail row={r} />
                </TableCell>
                <TableCell className="text-right tabular-nums">{r.amountText}</TableCell>
                <TableCell className="min-w-24 whitespace-normal">{r.memo}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      {(filter.page > 1 || hasNext) && (
        <div className="flex items-center justify-end gap-2">
          {filter.page > 1 && (
            <Button variant="outline" size="sm" render={<Link href={page(filter.page - 1)} />}>
              前のページ
            </Button>
          )}
          <span className="tabular-nums">{filter.page}</span>
          {hasNext && (
            <Button variant="outline" size="sm" render={<Link href={page(filter.page + 1)} />}>
              次のページ
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

/** 閉じていても分かるように、既定と違う条件を短く並べる */
function filterLabels(f: Filter): string[] {
  return [
    f.kinds.length !== PARTNER_LOG_KINDS.length ? f.kinds.map((k) => LOG_KIND_LABEL[k]).join("・") : null,
    f.from || f.to ? `${f.from ? formatDateSlash(f.from) : ""}〜${f.to ? formatDateSlash(f.to) : ""}` : null,
  ].filter((s): s is string => s !== null);
}

function LogFilter({ filter, base }: { filter: Filter; base: string }) {
  const [open, setOpen] = useState(false);
  const labels = filterLabels(filter);
  return (
    <Collapsible open={open} onOpenChange={setOpen} className="rounded-xl border bg-card">
      <div className="flex flex-wrap items-center gap-2 px-4 py-2">
        <CollapsibleTrigger render={<Button variant="ghost" size="sm" />}>
          <FilterIcon />
          {COPY.filter.title}
          <ChevronDownIcon className={open ? "rotate-180" : undefined} />
        </CollapsibleTrigger>
        {labels.length > 0 && <span className="text-sm text-muted-foreground">{labels.join(" ")}</span>}
      </div>
      <CollapsibleContent>
        {/* URL が変わったら（適用・戻る）入力を URL の条件に戻す */}
        <LogFilterForm key={toPartnerLogQuery(filter)} filter={filter} base={base} />
      </CollapsibleContent>
    </Collapsible>
  );
}

function LogFilterForm({ filter, base }: { filter: Filter; base: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const [v, setV] = useState(filter);
  // 条件を替えたら 1 ページ目へ。開いているダイアログ（entry・refund）は付けない
  const apply = (f: Filter) => {
    const q = toPartnerLogQuery({ ...f, page: 1 });
    router.push(q ? `${pathname}?${q}` : base);
  };
  const toggle = (k: PartnerLogKind, on: boolean) =>
    setV((p) => ({ ...p, kinds: PARTNER_LOG_KINDS.filter((x) => (x === k ? on : p.kinds.includes(x))) }));
  const c = COPY.filter;
  return (
    <form
      className="flex flex-col gap-4 border-t px-4 py-4"
      onSubmit={(e) => {
        e.preventDefault();
        apply(v);
      }}
    >
      <div className="flex flex-wrap gap-x-4 gap-y-2">
        {PARTNER_LOG_KINDS.map((k) => (
          <label key={k} className="flex items-center gap-2 text-sm">
            <Checkbox checked={v.kinds.includes(k)} onCheckedChange={(on) => toggle(k, on === true)} />
            {LOG_KIND_LABEL[k]}
          </label>
        ))}
      </div>
      <div className="flex flex-wrap items-end gap-2">
        <Field id="log-from" label={c.from}>
          <Input
            id="log-from"
            type="date"
            value={v.from ?? ""}
            onChange={(e) => setV((p) => ({ ...p, from: (e.target.value || null) as Filter["from"] }))}
          />
        </Field>
        <Field id="log-to" label={c.to}>
          <Input
            id="log-to"
            type="date"
            value={v.to ?? ""}
            onChange={(e) => setV((p) => ({ ...p, to: (e.target.value || null) as Filter["to"] }))}
          />
        </Field>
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
