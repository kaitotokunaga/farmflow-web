"use client";

// 責務: お金 › 精算（設計 §6.5）。取引先の表と、開いた取引先の請求／支払のチェック・見込み・額と日付の欄・確認・実行。
//       見込みは列の差額で計算し（仮決定 52）、額の内訳はサーバーが実行のときに計算し直す
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import type { z } from "zod";

import { BusyOverlay } from "@/components/form/busy-overlay";
import { ConfirmDialog } from "@/components/form/confirm-dialog";
import { Field } from "@/components/form/field";
import { OverpayNotice } from "@/components/form/overpay-notice";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatYen } from "@/core/decimal";
import { formatDateSlash } from "@/core/date-only";
import { partnerDetailHref, type Overpay } from "@/core/overpay";
import type { DateOnly } from "@/core/primitives";
import type { ActionResult } from "@/platform/action-result";

import { cashAmountFromField, SETTLE_LABEL } from "../rules/cash";
import {
  NEW_CASH_ENTRY,
  planSettlementCash,
  previewSettlement,
  SETTLE_COPY,
  settleCashRowText,
  settleDoneText,
  settleOffsetRowText,
  SettlePartnerInput,
  settlePreviewText,
  type SettleResult,
} from "../rules/settle-partner";
import type { Side } from "../rules/settlement-close";
import { cashLabel } from "../rules/settlement-input";
import { WEIGHT_UNCONFIRMED } from "../rules/settlement-text";
import type { SettlementBoardPartner, SettlementBoardRow, SettlementBoardUnit } from "../server/settlement-board";

export type Settle = (input: z.input<typeof SettlePartnerInput>) => Promise<ActionResult<SettleResult>>;

const settleHref = (partnerId: string) => `/settle?partner=${partnerId}`;
const amountCell = "shrink-0 whitespace-nowrap text-right tabular-nums";

export function SettleBoard({
  rows,
  partner,
  today,
  settle,
}: {
  rows: SettlementBoardRow[];
  partner: SettlementBoardPartner | null;
  today: DateOnly;
  settle: Settle;
}) {
  return (
    <div className="flex flex-col gap-4">
      <h2 className="text-base font-semibold">{SETTLE_COPY.title}</h2>
      <PartnerTable rows={rows} selectedId={partner?.partnerId ?? null} />
      {/* 取引先を替えたらチェックと欄を初めに戻す */}
      {partner && <PartnerPanel key={partner.partnerId} partner={partner} today={today} settle={settle} />}
    </div>
  );
}

function PartnerTable({ rows, selectedId }: { rows: SettlementBoardRow[]; selectedId: string | null }) {
  const c = SETTLE_COPY.columns;
  if (rows.length === 0) return <p className="text-muted-foreground">{SETTLE_COPY.empty}</p>;
  const oldest = (r: SettlementBoardRow) => (r.oldestIssueDate ? formatDateSlash(r.oldestIssueDate) : "");
  return (
    <>
      {/* スマホはカードの列（取引先名・差引・最古） */}
      <ul aria-label={c.partner} className="flex flex-col gap-2 md:hidden">
        {rows.map((r) => (
          <li key={r.partnerId}>
            <Link
              href={settleHref(r.partnerId)}
              aria-current={r.partnerId === selectedId ? "true" : undefined}
              className="flex items-center justify-between gap-2 rounded-xl border bg-card p-3 text-sm aria-[current=true]:bg-muted"
            >
              <span className="min-w-0 font-medium break-all">{r.partnerName}</span>
              <span className="flex shrink-0 flex-col items-end">
                <span className={amountCell}>{formatYen(r.net)}</span>
                <span className="text-xs text-muted-foreground tabular-nums">{oldest(r)}</span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
      <div className="hidden max-h-[50svh] overflow-auto rounded-xl border md:block">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{c.partner}</TableHead>
              <TableHead className="text-right">{c.receive}</TableHead>
              <TableHead className="text-right">{c.pay}</TableHead>
              <TableHead className="text-right">{c.net}</TableHead>
              <TableHead>{c.oldestUnpaid}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((r) => (
              <TableRow
                key={r.partnerId}
                className="relative"
                data-state={r.partnerId === selectedId ? "selected" : undefined}
              >
                <TableCell className="whitespace-normal">
                  {/* 行全体を押せる（リンクを行いっぱいに広げる。取引先詳細のログと同じ形） */}
                  <Link href={settleHref(r.partnerId)} className="after:absolute after:inset-0 after:content-['']">
                    {r.partnerName}
                  </Link>
                </TableCell>
                <TableCell className={amountCell}>{formatYen(r.receivable)}</TableCell>
                <TableCell className={amountCell}>{formatYen(r.payable)}</TableCell>
                <TableCell className={amountCell}>{formatYen(r.net)}</TableCell>
                <TableCell className="tabular-nums">{oldest(r)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </>
  );
}

const toRoom = (us: readonly SettlementBoardUnit[]) =>
  us.map((u) => ({ id: u.id, issueDate: u.issueDate, unitNumber: u.unitNumber, room: Math.max(0, u.difference) }));
const sum = (ns: readonly number[]) => ns.reduce((s, n) => s + n, 0);

function PartnerPanel({
  partner,
  today,
  settle,
}: {
  partner: SettlementBoardPartner;
  today: DateOnly;
  settle: Settle;
}) {
  const router = useRouter();
  // 外したチェック（既定は全部チェック。読み直しで増えた行もチェックに入る）
  const [excluded, setExcluded] = useState<ReadonlySet<string>>(new Set());
  // 手で直した額。見せている側が変わったら既定に戻す
  const [edit, setEdit] = useState<{ side: Side; text: string } | null>(null);
  const [entryDate, setEntryDate] = useState<string>(today);
  const [memo, setMemo] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [overpay, setOverpay] = useState<Overpay | null>(null);
  const [pending, startTransition] = useTransition();

  // 清算重量未確定の支払は選べず、見込みにも入れない（仮決定 46）
  const isIn = (u: SettlementBoardUnit) => !u.amountUnconfirmed && !excluded.has(u.id);
  const picked = { receivable: partner.receivables.filter(isIn), payable: partner.payables.filter(isIn) };
  const preview = previewSettlement({
    receivables: toRoom(picked.receivable),
    payables: toRoom(picked.payable),
    linked: partner.linked,
  });
  const side = preview.cashSide;
  if (edit && edit.side !== side) setEdit(null);
  const amountText = edit && edit.side === side ? edit.text : String(preview.defaultAmount);
  const amount = side ? cashAmountFromField(amountText) : 0;
  const offsetTotal = sum(preview.offsets.map((o) => o.amount));
  const previewText = settlePreviewText({ offsetTotal, remaining: preview.defaultAmount, cashSide: side });
  const pickedCount = picked.receivable.length + picked.payable.length;
  // 押せない理由（実行中は理由でないので出さない）
  const nothing = !pending && (pickedCount === 0 || (amount === 0 && preview.offsets.length === 0));
  const input: z.input<typeof SettlePartnerInput> = {
    partnerId: partner.partnerId,
    receivables: picked.receivable.map(({ id, version }) => ({ id, version })),
    payables: picked.payable.map(({ id, version }) => ({ id, version })),
    amount,
    cashSide: amount === 0 ? null : side,
    entryDate,
    memo: memo || null,
  };

  const toggle = (id: string) =>
    setExcluded((s) => {
      const next = new Set(s);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  function start() {
    const parsed = SettlePartnerInput.safeParse(input);
    if (!parsed.success) {
      toast.error(SETTLE_COPY.failTitle, { description: parsed.error.issues[0].message });
      return;
    }
    setConfirming(true);
  }

  function run() {
    setConfirming(false);
    startTransition(async () => {
      const r = await settle(input);
      if (r.ok) {
        toast.success(SETTLE_COPY.doneTitle, { description: settleDoneText(r.data) });
        setOverpay(r.data.overpay);
        setExcluded(new Set());
        setEdit(null);
        setMemo("");
        return;
      }
      toast.error(SETTLE_COPY.failTitle, { description: r.error.message });
      // 古い表のまま開いておかない（refreshOnOk は失敗では読み直さない）
      router.refresh();
    });
  }

  return (
    <section aria-label={partner.partnerName} className="flex flex-col gap-4 border-t pt-4">
      <h3 className="font-semibold">{partner.partnerName}</h3>
      <div className="grid gap-4 md:grid-cols-2">
        {(["receivable", "payable"] as const).map((s) => (
          <div key={s} className="flex flex-col gap-2">
            <h4 className="text-sm font-medium">{SETTLE_COPY.headings[s]}</h4>
            <ul aria-label={SETTLE_COPY.headings[s]} className="flex flex-col gap-2">
              {(s === "receivable" ? partner.receivables : partner.payables).map((u) => (
                <UnitRow key={u.id} unit={u} checked={isIn(u)} onToggle={() => toggle(u.id)} />
              ))}
            </ul>
          </div>
        ))}
      </div>
      {/* スマホでも額・日付と［精算する］が見えるよう、下に固定する */}
      <div className="sticky bottom-0 flex flex-col gap-3 border-t bg-background py-3">
        <p className="tabular-nums">{previewText}</p>
        <div className="flex flex-wrap items-end gap-3">
          {side && (
            <Field id="settle-amount" label={cashLabel(side)}>
              <Input
                id="settle-amount"
                inputMode="decimal"
                className="w-36 text-right tabular-nums"
                value={amountText}
                onChange={(e) => setEdit({ side, text: e.target.value })}
              />
            </Field>
          )}
          <Field id="settle-date" label={SETTLE_COPY.dateLabel}>
            <Input
              id="settle-date"
              type="date"
              className="w-40"
              value={entryDate}
              onChange={(e) => setEntryDate(e.target.value)}
            />
          </Field>
          <div className="min-w-40 flex-1">
            <Field id="settle-memo" label={SETTLE_COPY.memoLabel}>
              <Input id="settle-memo" value={memo} onChange={(e) => setMemo(e.target.value)} />
            </Field>
          </div>
          <Button
            type="button"
            disabled={pending || nothing}
            aria-describedby={nothing ? "settle-nothing" : undefined}
            onClick={start}
          >
            {SETTLE_LABEL}
          </Button>
          {nothing && (
            <p id="settle-nothing" className="self-center text-sm text-muted-foreground">
              {SETTLE_COPY.nothing}
            </p>
          )}
        </div>
      </div>
      <BusyOverlay show={pending} label={SETTLE_COPY.busy} />
      <ConfirmDialog
        open={confirming}
        title={SETTLE_COPY.confirmTitle}
        fact={previewText}
        confirmLabel={SETTLE_LABEL}
        cancelLabel={SETTLE_COPY.cancelLabel}
        onConfirm={run}
        onCancel={() => setConfirming(false)}
      >
        {confirming && (
          <ul aria-label={SETTLE_COPY.confirmTitle} className="flex flex-col gap-1 text-sm tabular-nums">
            {confirmRows(partner, picked, preview.offsets, side, amount, entryDate as DateOnly).map((t, i) => (
              <li key={i} className="whitespace-pre-wrap">
                {t}
              </li>
            ))}
          </ul>
        )}
      </ConfirmDialog>
      <OverpayNotice
        overpay={overpay}
        onClose={() => setOverpay(null)}
        onOpenPartner={() => {
          setOverpay(null);
          if (overpay) router.push(partnerDetailHref(overpay.partnerId));
        }}
      />
    </section>
  );
}

function UnitRow({ unit, checked, onToggle }: { unit: SettlementBoardUnit; checked: boolean; onToggle: () => void }) {
  const id = `settle-unit-${unit.id}`;
  return (
    <li className="flex items-start gap-3 rounded-lg border p-3">
      <Checkbox
        id={id}
        className="mt-0.5"
        checked={checked}
        disabled={unit.amountUnconfirmed}
        onCheckedChange={onToggle}
      />
      <label htmlFor={id} className="flex flex-1 flex-col gap-0.5">
        <span className="flex justify-between gap-2">
          <span className="tabular-nums">
            {unit.unitNumber} {formatDateSlash(unit.issueDate)}
          </span>
          <span className={amountCell}>{unit.amountUnconfirmed ? WEIGHT_UNCONFIRMED : formatYen(unit.difference)}</span>
        </span>
        {unit.amountUnconfirmed && (
          <span className="text-xs text-muted-foreground">{SETTLE_COPY.unconfirmedReason}</span>
        )}
      </label>
    </li>
  );
}

/** 確認の行: 新しい相殺の組と、入金／出金の割り振り（相殺の見込みを引いた差額で。前からの未充当を使う分を添える） */
function confirmRows(
  partner: SettlementBoardPartner,
  picked: Record<Side, SettlementBoardUnit[]>,
  offsets: ReturnType<typeof previewSettlement>["offsets"],
  side: Side | null,
  amount: number,
  entryDate: DateOnly,
): string[] {
  const units = [...partner.receivables, ...partner.payables];
  const numberOf = (id: string) => units.find((u) => u.id === id)!.unitNumber;
  const offsetRows = offsets.map((o) =>
    settleOffsetRowText({
      receivableNumber: numberOf(o.receivableId),
      payableNumber: numberOf(o.payableId),
      amount: o.amount,
    }),
  );
  if (!side || amount === 0) return offsetRows;
  const offsetOn = (id: string) =>
    sum(offsets.filter((o) => o.receivableId === id || o.payableId === id).map((o) => o.amount));
  const cash = planSettlementCash({
    units: picked[side].map((u) => ({ ...u, difference: Math.max(0, u.difference) - offsetOn(u.id) })),
    amount,
    entryDate,
    ...partner.sources[side],
  });
  const cashRows = [
    ...(cash.direct ? [{ unitId: cash.direct.unitId, amount: cash.direct.amount, fromBalance: 0 }] : []),
    ...cash.applied.map((a) => ({
      unitId: a.unitId,
      amount: sum(a.allocations.map((x) => x.amount)),
      fromBalance: sum(a.allocations.filter((x) => x.cashEntryId !== NEW_CASH_ENTRY).map((x) => x.amount)),
    })),
  ].map((r) => settleCashRowText(side, { unitNumber: numberOf(r.unitId), ...r }));
  return [...offsetRows, ...cashRows];
}
