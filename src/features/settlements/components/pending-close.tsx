"use client";
// 責務: 締め待ち（未算入の伝票がある取引先 × 区分を選んで請求／支払を自動作成。WinUI SettlementUnitListPage の自動作成、設計 §6）。条件の正は URL、選択は画面の state（外した行のキーの集合）
import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { InfoIcon } from "lucide-react";
import { toast } from "sonner";

import { BusyOverlay } from "@/components/form/busy-overlay";
import { ConfirmDialog } from "@/components/form/confirm-dialog";
import { Field } from "@/components/form/field";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDateSlash } from "@/core/date-only";
import { periodPreset } from "@/core/list-query";
import type { DateOnly } from "@/core/primitives";
import type { ActionResult } from "@/platform/action-result";

import {
  AUTO_CREATE_BUSY,
  autoCreateConfirmCopy,
  autoCreateErrorCopy,
  autoCreateResultText,
  beforePeriodText,
  CLEAR_ALL_LABEL,
  closingHref,
  INCLUDE_BEFORE_LABEL,
  openListLabel,
  pendingDescription,
  pendingEmptyText,
  pendingRowKey,
  pendingRowText,
  SELECT_ALL_LABEL,
  selectedCountText,
  SIDE_TAB_LABEL,
  toSelections,
  type AutoCreateInput,
  type ClosingQuery,
  type PendingRowKey,
} from "../rules/auto-create";
import type { Side } from "../rules/settlement-close";
import { partnerLabel } from "../rules/settlement-input";
import type { PendingCloseData, PendingCloseRow } from "../server/pending-close";

export type AutoCreate = (input: unknown) => Promise<ActionResult<{ createdCount: number }>>;
export type CountUnpriced = (input: unknown) => Promise<ActionResult<number>>;

type Props = {
  query: ClosingQuery;
  today: DateOnly;
  data: PendingCloseData;
  autoCreate: AutoCreate;
  countUnpriced: CountUnpriced;
};

const PRESETS = [
  ["当月", 0],
  ["先月", 1],
  ["先々月", 2],
] as const;

const listPath = (side: Side) => (side === "receivable" ? "/invoices" : "/payments");

export function PendingClose({ query, today, data, autoCreate, countUnpriced }: Props) {
  const { side, from, to } = query;
  const router = useRouter();
  const go = (q: Partial<ClosingQuery>) => router.push(closingHref({ side, from, to, ...q }));
  return (
    <div className="flex flex-col gap-4">
      <h2 className="text-base font-semibold">締め待ち</h2>
      <div role="group" aria-label="側" className="flex w-fit rounded-lg border p-0.5">
        {(["receivable", "payable"] as const).map((s) => (
          <Button
            key={s}
            size="sm"
            variant={s === side ? "default" : "ghost"}
            aria-current={s === side ? "page" : undefined}
            render={<Link href={closingHref({ side: s, from, to })} />}
          >
            {SIDE_TAB_LABEL[s]}
          </Button>
        ))}
      </div>
      <div className="flex flex-wrap items-end gap-3">
        {/* URL が変わったら（Chip・期間に含める・戻る）欄を URL の値に戻す */}
        <DateField
          key={`from:${from}`}
          id="closing-from"
          label="開始日"
          value={from}
          onCommit={(v) => go({ from: v })}
        />
        <DateField key={`to:${to}`} id="closing-to" label="終了日" value={to} onCommit={(v) => go({ to: v })} />
        <div className="flex gap-1">
          {PRESETS.map(([label, back]) => (
            <Button key={label} type="button" variant="outline" size="sm" onClick={() => go(periodPreset(today, back))}>
              {label}
            </Button>
          ))}
        </div>
      </div>
      <p className="text-sm text-muted-foreground">{pendingDescription(side)}</p>
      {data.before && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-notice-border bg-notice px-4 py-2 text-sm text-notice-foreground">
          <InfoIcon className="size-4 shrink-0" aria-hidden />
          <span className="flex-1">{beforePeriodText(side, data.before.count, data.before.oldestDate)}</span>
          <Button type="button" variant="outline" size="sm" onClick={() => go({ from: data.before!.oldestDate })}>
            {INCLUDE_BEFORE_LABEL}
          </Button>
        </div>
      )}
      {/* 側・期間を変えたら選び直し（全部入り）。作った後の読み直しでは外した印を保つ */}
      <Selection
        key={`${side}:${from}:${to}`}
        query={query}
        rows={data.rows}
        autoCreate={autoCreate}
        countUnpriced={countUnpriced}
      />
    </div>
  );
}

/** 日付の欄。打っている途中（年の桁など）で URL を変えないよう、離れたとき・Enter で確定する */
function DateField({
  id,
  label,
  value,
  onCommit,
}: {
  id: string;
  label: string;
  value: DateOnly;
  onCommit: (v: DateOnly) => void;
}) {
  const [v, setV] = useState<string>(value);
  // 年が 5 桁以上などの形でない値は送らない
  const commit = () => /^\d{4}-\d{2}-\d{2}$/.test(v) && v !== value && onCommit(v as DateOnly);
  return (
    <Field id={id} label={label}>
      <Input
        id={id}
        type="date"
        className="w-40"
        value={v}
        onChange={(e) => setV(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => e.key === "Enter" && commit()}
      />
    </Field>
  );
}

type PartnerGroup = { partnerId: string; partnerName: string; rows: PendingCloseRow[] };

/** 行は取引先ごとに並んで届く（取引先の最古の昇順）ので、続く行を束ねる */
function groupByPartner(rows: readonly PendingCloseRow[]): PartnerGroup[] {
  const groups: PartnerGroup[] = [];
  for (const r of rows) {
    const last = groups.at(-1);
    if (last?.partnerId === r.partnerId) last.rows.push(r);
    else groups.push({ partnerId: r.partnerId, partnerName: r.partnerName, rows: [r] });
  }
  return groups;
}

function Selection({
  query,
  rows,
  autoCreate,
  countUnpriced,
}: {
  query: ClosingQuery;
  rows: PendingCloseRow[];
  autoCreate: AutoCreate;
  countUnpriced: CountUnpriced;
}) {
  const { side } = query;
  const router = useRouter();
  const [excluded, setExcluded] = useState<ReadonlySet<PendingRowKey>>(new Set());
  const [confirm, setConfirm] = useState<{ input: AutoCreateInput; unpriced: number } | null>(null);
  const [counting, startCount] = useTransition();
  const [creating, startCreate] = useTransition();
  const groups = groupByPartner(rows);
  const selections = toSelections(rows, excluded);
  const partner = partnerLabel(side);

  const setRows = (targets: readonly PendingCloseRow[], include: boolean) =>
    setExcluded((prev) => {
      const next = new Set(prev);
      for (const r of targets) {
        if (include) next.delete(pendingRowKey(r));
        else next.add(pendingRowKey(r));
      }
      return next;
    });
  const isIn = (r: PendingCloseRow) => !excluded.has(pendingRowKey(r));
  const groupState = (g: PartnerGroup) => {
    const n = g.rows.filter(isIn).length;
    return { checked: n === g.rows.length, indeterminate: n > 0 && n < g.rows.length };
  };

  const showError = (error: Parameters<typeof autoCreateErrorCopy>[1]) => {
    const { title, description } = autoCreateErrorCopy(side, error);
    toast.error(title, { description });
  };

  function start() {
    const input: AutoCreateInput = { side, from: query.from, to: query.to, selections };
    if (side === "receivable") return setConfirm({ input, unpriced: 0 });
    startCount(async () => {
      const r = await countUnpriced(input);
      if (r.ok) setConfirm({ input, unpriced: r.data });
      else showError(r.error);
    });
  }

  function run() {
    const input = confirm!.input;
    setConfirm(null);
    startCreate(async () => {
      const r = await autoCreate(input);
      if (!r.ok) return showError(r.error);
      toast.success(autoCreateResultText(side, r.data.createdCount), {
        action: { label: openListLabel(side), onClick: () => router.push(listPath(side)) },
      });
    });
  }

  if (rows.length === 0) return <p className="text-muted-foreground">{pendingEmptyText(side)}</p>;

  const copy = confirm && autoCreateConfirmCopy(side, confirm.input.selections.length, confirm.unpriced);
  return (
    <>
      <div className="flex gap-2">
        <Button type="button" variant="outline" size="sm" onClick={() => setRows(rows, true)}>
          {SELECT_ALL_LABEL}
        </Button>
        <Button type="button" variant="outline" size="sm" onClick={() => setRows(rows, false)}>
          {CLEAR_ALL_LABEL}
        </Button>
      </div>
      <div className="hidden rounded-xl border md:block">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-10" />
              <TableHead>{partner}</TableHead>
              <TableHead>区分</TableHead>
              <TableHead>未算入</TableHead>
              <TableHead>最古の取引</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {groups.flatMap((g) =>
              g.rows.map((r, i) => (
                <TableRow key={pendingRowKey(r)}>
                  <TableCell>
                    <Checkbox
                      aria-label={`${r.partnerName} ${r.categoryName} を選ぶ`}
                      checked={isIn(r)}
                      onCheckedChange={(c) => setRows([r], c)}
                    />
                  </TableCell>
                  <TableCell>
                    {i === 0 && (
                      <span className="flex items-center gap-2">
                        {g.partnerName}
                        <Checkbox
                          aria-label={`${g.partnerName} をまとめて選ぶ`}
                          {...groupState(g)}
                          onCheckedChange={(c) => setRows(g.rows, c)}
                        />
                      </span>
                    )}
                  </TableCell>
                  <TableCell>{r.categoryName}</TableCell>
                  <TableCell className="whitespace-normal tabular-nums">{pendingRowText(side, r)}</TableCell>
                  <TableCell className="tabular-nums">{formatDateSlash(r.oldestDate)}</TableCell>
                </TableRow>
              )),
            )}
          </TableBody>
        </Table>
      </div>
      <ul aria-label={partner} className="flex flex-col gap-3 md:hidden">
        {groups.map((g) => (
          <li key={g.partnerId} className="flex flex-col gap-2 rounded-xl border p-3">
            <label className="flex items-center gap-3 font-medium">
              <Checkbox {...groupState(g)} onCheckedChange={(c) => setRows(g.rows, c)} />
              {g.partnerName}
            </label>
            {g.rows.map((r) => (
              <label key={pendingRowKey(r)} className="flex items-start gap-3 pl-7">
                <Checkbox className="mt-0.5" checked={isIn(r)} onCheckedChange={(c) => setRows([r], c)} />
                <span className="flex flex-1 flex-col gap-0.5">
                  <span className="flex justify-between gap-2">
                    <span>{r.categoryName}</span>
                    <span className="text-muted-foreground tabular-nums">最古 {formatDateSlash(r.oldestDate)}</span>
                  </span>
                  <span className="tabular-nums">{pendingRowText(side, r)}</span>
                </span>
              </label>
            ))}
          </li>
        ))}
      </ul>
      {/* 取引先が多くても押せるよう、下に固定する */}
      <div className="sticky bottom-0 flex items-center justify-end gap-3 border-t bg-background py-3">
        <span className="text-sm tabular-nums">{selectedCountText(side, selections.length)}</span>
        <Button type="button" disabled={selections.length === 0 || counting || creating} onClick={start}>
          自動作成
        </Button>
      </div>
      <BusyOverlay show={counting || creating} label={creating ? AUTO_CREATE_BUSY : undefined} />
      <ConfirmDialog
        open={copy !== null}
        title={copy?.title ?? ""}
        fact={copy?.fact ?? ""}
        caption={copy?.caption}
        confirmLabel={copy?.confirmLabel ?? ""}
        cancelLabel={copy?.cancelLabel ?? ""}
        onConfirm={run}
        onCancel={() => setConfirm(null)}
      />
    </>
  );
}
