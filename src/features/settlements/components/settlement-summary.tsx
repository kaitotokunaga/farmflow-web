"use client";

// 責務: 請求／支払の詳細の右下に浮かぶサマリ（WinUI Detail.xaml:523-536・610-656・RefreshCombinedSummary）。閉じると 請求額／支払額 と 残額、開くとバッジ・番号・小計・消費税・合計・繰越の受入・相殺額・入金額／出金額・繰越の払出
import { ChevronDownIcon, ChevronUpIcon } from "lucide-react";
import { useState } from "react";

import { Badge } from "@/components/ui/badge";

import { cashCarryoverLabel } from "../rules/carryover";
import { DELIVERY_LABEL, type DeliveryStatus } from "../rules/delivery-status";
import type { CashProgress, Side } from "../rules/settlement-close";
import { cashLabel, sideLabel, unitNumberLabel } from "../rules/settlement-input";
import { detailCashLabel, summaryLines, WEIGHT_UNCONFIRMED } from "../rules/settlement-text";

type Lines = ReturnType<typeof summaryLines>;

function Row({ label, value, sub = false }: { label: string; value: string; sub?: boolean }) {
  return (
    <div
      className={sub ? "flex justify-between gap-8 pl-2 text-xs text-muted-foreground" : "flex justify-between gap-8"}
    >
      <span>{label}</span>
      {/* 「{番号} からの繰越額」のように長い見出しでも、額は折り返さない */}
      <span className="shrink-0 whitespace-nowrap tabular-nums">{value}</span>
    </div>
  );
}

export function SettlementSummary({
  side,
  lines,
  unitNumber,
  deliveryStatus,
  cashProgress,
  amountUnconfirmed,
}: {
  side: Side;
  lines: Lines;
  unitNumber: string | null;
  deliveryStatus: DeliveryStatus;
  cashProgress: CashProgress;
  amountUnconfirmed: boolean;
}) {
  const [open, setOpen] = useState(false);
  return (
    <section
      aria-label="サマリ"
      className="fixed right-4 bottom-4 z-40 flex w-72 flex-col gap-2 rounded-xl border bg-card p-4 text-sm shadow-lg"
    >
      {open && (
        <>
          <div className="flex flex-wrap gap-2">
            <Badge
              variant={
                deliveryStatus === "delivered" ? "done" : deliveryStatus === "needs_redelivery" ? "warn" : "outline"
              }
            >
              {DELIVERY_LABEL[deliveryStatus]}
            </Badge>
            <Badge variant={cashProgress === "paid" ? "done" : "outline"}>{detailCashLabel(cashProgress)}</Badge>
            {side === "payable" && amountUnconfirmed && <Badge variant="warn">{WEIGHT_UNCONFIRMED}</Badge>}
          </div>
          <Row label={unitNumberLabel(side)} value={unitNumber ?? "-"} />
          <Row label="小計" value={lines.subtotal} />
          {lines.subtotalByRate.map((r) => (
            <Row key={r.label} label={r.label} value={r.amount} sub />
          ))}
          <Row label="消費税" value={lines.tax} />
          {lines.taxByRate.map((r) => (
            <Row key={r.label} label={r.label} value={r.amount} sub />
          ))}
          <Row label="合計" value={lines.total} />
          <hr />
          {lines.carryoverReceive.length > 0 && (
            <>
              {lines.carryoverReceive.map((r, i) => (
                <Row key={i} label={r.label} value={r.amount} />
              ))}
              <hr />
            </>
          )}
          <Row label="相殺額" value={lines.offset} />
          {lines.cashCarryover && <Row label={cashCarryoverLabel(side)} value={lines.cashCarryover} />}
          <Row label={`${cashLabel(side)}額`} value={lines.cash} />
          {lines.carryoverPayout.map((r, i) => (
            <Row key={i} label={r.label} value={r.amount} />
          ))}
          <hr />
        </>
      )}
      <button
        type="button"
        aria-expanded={open}
        aria-label={open ? "サマリを閉じる" : "サマリを開く"}
        className="flex flex-col gap-1 text-left"
        onClick={() => setOpen((o) => !o)}
      >
        <span className="flex items-center justify-between gap-8 font-semibold">
          <span>{sideLabel(side)}額</span>
          <span className="flex items-center gap-1 tabular-nums">
            {lines.target}
            {open ? <ChevronDownIcon className="size-4" /> : <ChevronUpIcon className="size-4" />}
          </span>
        </span>
        <span className="flex justify-between gap-8 pr-5">
          <span>残額</span>
          <span className="tabular-nums">{lines.remaining}</span>
        </span>
      </button>
    </section>
  );
}
