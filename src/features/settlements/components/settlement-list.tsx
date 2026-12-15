"use client";

// 責務: 請求一覧／支払一覧（サマリ・絞り込み・表・ページ送り。WinUI SettlementUnitListPage）。表示だけで、読み出しは app のページが行う
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { BanknoteIcon, CheckIcon, PencilIcon, PlusIcon, TrendingDownIcon, TrendingUpIcon } from "lucide-react";
import { toast } from "sonner";

import { OverpayNotice } from "@/components/form/overpay-notice";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDateSlash } from "@/core/date-only";
import { partnerDetailHref, type Overpay } from "@/core/overpay";
import { summaryText, type ListSummary } from "@/core/list-query";
import type { DateOnly } from "@/core/primitives";
import { cn } from "@/lib/utils";

import { closingHref } from "../rules/auto-create";
import { listCashBlocked, registerCashLabel } from "../rules/cash";
import type { Side } from "../rules/settlement-close";
import { partnerLabel, sideLabel, unitNumberLabel } from "../rules/settlement-input";
import { summaryTrend, toSettlementListQuery, type SettlementListFilter as Filter } from "../rules/settlement-list";
import { CASH_DISPLAY_LABEL, cashDisplayLabel, EMPTY_TEXT, listAmountText } from "../rules/settlement-text";
import type { SettlementListRow } from "../server/settlement-list";
import { CashEntryDialog, type PostCash } from "./cash-entry-dialog";
import { DeliveryBadgeMenu, type SetDelivery } from "./delivery-badge-menu";
import { SettlementListFilter } from "./settlement-list-filter";

export type SettlementSummary = { month: ListSummary; prevMonth: ListSummary; open: ListSummary };

const head = "sticky top-0 z-10 bg-background";
// 操作の列は右に固定して、横にはみ出しても開けるようにする（行の hover の色も合わせる。販売の一覧と同じ）
const edge = "sticky right-0 bg-background group-hover/row:bg-muted";
const wrap = "min-w-24 whitespace-normal";

const settlementBasePath = (side: Side) => (side === "receivable" ? "/invoices" : "/payments");

function Trend({ delta, unit }: { delta: number; unit: "count" | "amount" }) {
  const t = summaryTrend(delta, unit);
  const Icon = t.direction === "up" ? TrendingUpIcon : TrendingDownIcon;
  return (
    <span className={cn("flex items-center gap-1 text-sm", t.direction === "flat" && "text-muted-foreground")}>
      {t.direction !== "flat" && <Icon className="size-4" aria-label={t.direction === "up" ? "増" : "減"} />}
      {t.text}
    </span>
  );
}

function SummaryCards({ side, summary }: { side: Side; summary: SettlementSummary }) {
  const { month, prevMonth, open } = summary;
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <section aria-label={`当月${sideLabel(side)}`} className="rounded-xl border bg-card px-4 py-3">
        <div className="text-xs text-muted-foreground">当月{sideLabel(side)}</div>
        <div className="text-lg font-semibold tabular-nums">{summaryText(month)}</div>
        <div className="flex gap-3 tabular-nums">
          <Trend delta={month.count - prevMonth.count} unit="count" />
          <Trend delta={month.taxExcluded - prevMonth.taxExcluded} unit="amount" />
        </div>
      </section>
      <section aria-label="未決済" className="rounded-xl border bg-card px-4 py-3">
        <div className="text-xs text-muted-foreground">未決済</div>
        <div className="text-lg font-semibold tabular-nums">{summaryText(open)}</div>
      </section>
    </div>
  );
}

export function SettlementList({
  side,
  today,
  filter,
  partners,
  rows,
  hasNext,
  summary,
  setDelivery,
  postCash,
}: {
  side: Side;
  today: DateOnly;
  filter: Filter;
  partners: { id: string; name: string }[];
  rows: SettlementListRow[];
  hasNext: boolean;
  summary: SettlementSummary;
  setDelivery: SetDelivery;
  postCash: PostCash;
}) {
  // 登録の後に行が絞り込みから外れても知らせが残るよう、ダイアログと知らせは一覧で持つ
  const [cashUnit, setCashUnit] = useState<SettlementListRow | null>(null);
  const [overpay, setOverpay] = useState<Overpay | null>(null);
  const router = useRouter();
  /** 未確定の支払・クローズ扱いは先に知らせて止める */
  function startCash(r: SettlementListRow) {
    const blocked = listCashBlocked(side, r);
    if (blocked) toast.error(blocked.title, { description: `${blocked.fact}\n${blocked.caption}` });
    else setCashUnit(r);
  }
  const base = settlementBasePath(side);
  const href = (f: Partial<Filter>) => `${base}?${toSettlementListQuery({ ...filter, ...f }, today)}`;
  // 詳細から戻ったときに条件を残すため、今の条件を詳細へ渡す（販売と同じ）
  const listQuery = toSettlementListQuery(filter, today);
  const detail = (id: string) => `${base}/${id}${listQuery ? `?${new URLSearchParams({ list: listQuery })}` : ""}`;
  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-2">
        <h2 className="flex-1 text-base font-semibold">{sideLabel(side)}一覧</h2>
        <Button variant="outline" size="sm" render={<Link href={closingHref({ side })} />}>
          自動作成
        </Button>
        <Button size="sm" render={<Link href={`${base}/new`} />}>
          <PlusIcon />
          新規
        </Button>
      </div>
      <SummaryCards side={side} summary={summary} />
      <SettlementListFilter side={side} today={today} filter={filter} partners={partners} />
      {/* 見出しを固定するため、縦のスクロールはこの枠で持つ（表の既定の枠は横だけ） */}
      <div className="max-h-[70svh] overflow-auto rounded-xl border [&>[data-slot=table-container]]:overflow-visible">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className={head}>{unitNumberLabel(side)}</TableHead>
              <TableHead className={head}>発行日</TableHead>
              <TableHead className={head}>名称</TableHead>
              <TableHead className={head}>{partnerLabel(side)}</TableHead>
              <TableHead className={cn(head, "text-right")}>{sideLabel(side)}額</TableHead>
              <TableHead className={cn(head, "text-center")}>交付ステータス</TableHead>
              <TableHead className={cn(head, "text-center")}>決済ステータス</TableHead>
              <TableHead className={cn(head, "right-0 z-20 w-20 text-center")}>操作</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.length === 0 && (
              <TableRow>
                <TableCell colSpan={8} className="text-center text-muted-foreground">
                  {EMPTY_TEXT.list}
                </TableCell>
              </TableRow>
            )}
            {rows.map((r) => {
              const cash = cashDisplayLabel(r);
              return (
                <TableRow key={r.id} className="group/row" title={r.memo ?? undefined}>
                  <TableCell className="tabular-nums">{r.unitNumber}</TableCell>
                  <TableCell className="tabular-nums">{formatDateSlash(r.issueDate)}</TableCell>
                  <TableCell className={wrap}>{r.name}</TableCell>
                  <TableCell className={wrap}>{r.partnerName}</TableCell>
                  <TableCell className="text-right tabular-nums">{listAmountText(r)}</TableCell>
                  <TableCell className="text-center">
                    <DeliveryBadgeMenu
                      side={side}
                      id={r.id}
                      version={r.version}
                      status={r.deliveryStatus}
                      amountUnconfirmed={r.amountUnconfirmed}
                      setDelivery={setDelivery}
                    />
                  </TableCell>
                  <TableCell className="text-center">
                    <Badge variant={cash === CASH_DISPLAY_LABEL.paid ? "secondary" : "outline"} className="w-20">
                      {cash === CASH_DISPLAY_LABEL.paid && <CheckIcon aria-hidden />}
                      {cash}
                    </Badge>
                  </TableCell>
                  <TableCell className={cn(edge, "whitespace-nowrap")}>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={`${r.unitNumber} の${registerCashLabel(side)}`}
                      title={registerCashLabel(side)}
                      onClick={() => startCash(r)}
                    >
                      <BanknoteIcon />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={`${r.unitNumber} を編集`}
                      render={<Link href={detail(r.id)} />}
                    >
                      <PencilIcon />
                    </Button>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>
      {(filter.page > 1 || hasNext) && (
        <div className="flex items-center justify-end gap-2">
          {filter.page > 1 && (
            <Button variant="outline" size="sm" render={<Link href={href({ page: filter.page - 1 })} />}>
              前のページ
            </Button>
          )}
          <span className="tabular-nums">{filter.page}</span>
          {hasNext && (
            <Button variant="outline" size="sm" render={<Link href={href({ page: filter.page + 1 })} />}>
              次のページ
            </Button>
          )}
        </div>
      )}
      {cashUnit && (
        <CashEntryDialog
          side={side}
          unit={cashUnit}
          postCash={postCash}
          onDone={(o) => {
            setCashUnit(null);
            setOverpay(o);
          }}
          onClose={() => setCashUnit(null)}
        />
      )}
      <OverpayNotice
        overpay={overpay}
        onClose={() => setOverpay(null)}
        onOpenPartner={() => {
          setOverpay(null);
          if (overpay) router.push(partnerDetailHref(overpay.partnerId));
        }}
      />
    </div>
  );
}
