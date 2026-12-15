// 責務: 取引先の仕入・販売のカード 2 枚（一覧は全体、詳細は 1 社。WinUI PAL.xaml・PAD.xaml:47-145）。総額は赤にしない、ほかは正の額を赤
import type { ReactNode } from "react";

import { formatYen } from "@/core/decimal";
import { cn } from "@/lib/utils";

import { documentTotalsText, isAlertAmount } from "../rules/partner-activity";
import type { PartnerTotals } from "../server/partner-summaries";

export type PartnerCardCopy = { title: string; total: string; unconfirmed: string; open: string; leftover: string };

/** 1 行（ラベルと額）。alert は正の額を赤にするか */
export function AmountRow({ label, value, alert = false }: { label: string; value: string; alert?: boolean }) {
  return (
    <div className="flex justify-between gap-4">
      <span className="text-muted-foreground">{label}</span>
      <span className={cn("text-right tabular-nums", alert && "text-destructive")}>{value}</span>
    </div>
  );
}

/** 系統ごとの値（カードと一覧のセルで共通） */
export function partnerSideAmounts(t: PartnerTotals, side: "purchase" | "sales") {
  const [total, ex, inc, open, leftover] =
    side === "purchase"
      ? [
          t.payableTargetTotal,
          t.unassignedPayableTaxExcluded,
          t.unassignedPayableTaxIncluded,
          t.payableOpen,
          t.prepaidBalance,
        ]
      : [
          t.receivableTargetTotal,
          t.unassignedReceivableTaxExcluded,
          t.unassignedReceivableTaxIncluded,
          t.receivableOpen,
          t.depositBalance,
        ];
  return { total, ex, inc, open, leftover };
}

function Card({
  totals,
  side,
  copy,
  action,
}: {
  totals: PartnerTotals;
  side: "purchase" | "sales";
  copy: PartnerCardCopy;
  action?: ReactNode;
}) {
  const a = partnerSideAmounts(totals, side);
  return (
    <section aria-label={copy.title} className="flex flex-col gap-1 rounded-xl border bg-card px-4 py-3 text-sm">
      <div className="flex min-h-8 items-center justify-between gap-2">
        <span className="font-semibold">{copy.title}</span>
        {action}
      </div>
      <AmountRow label={copy.total} value={formatYen(a.total)} />
      <AmountRow label={copy.unconfirmed} value={documentTotalsText(a.ex, a.inc)} alert={isAlertAmount(a.ex, a.inc)} />
      <AmountRow label={copy.open} value={formatYen(a.open)} alert={isAlertAmount(a.open)} />
      <AmountRow label={copy.leftover} value={formatYen(a.leftover)} alert={isAlertAmount(a.leftover)} />
    </section>
  );
}

export function PartnerCards({
  totals,
  copy,
  purchaseAction,
  salesAction,
}: {
  totals: PartnerTotals;
  copy: { purchaseCard: PartnerCardCopy; salesCard: PartnerCardCopy };
  /** 題の行の右（詳細の［返還］） */
  purchaseAction?: ReactNode;
  /** 題の行の右（詳細の［返金］） */
  salesAction?: ReactNode;
}) {
  return (
    <div className="grid gap-3 md:grid-cols-2">
      <Card totals={totals} side="purchase" copy={copy.purchaseCard} action={purchaseAction} />
      <Card totals={totals} side="sales" copy={copy.salesCard} action={salesAction} />
    </div>
  );
}
