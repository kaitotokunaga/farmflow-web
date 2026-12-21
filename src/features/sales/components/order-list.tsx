"use client";

// 責務: 受注ボードの受注の一覧（スマホはカード、広い画面は表）。行のチェックで同じ得意先の受注を選び、まとめて販売の新規を開く。設計 2026-12-22-orders-bundle
import Link from "next/link";
import { useId, useState } from "react";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDateSlash } from "@/core/date-only";

import { canBundle } from "../rules/order-prefill";
import { ORDER_BUNDLE_MAX } from "../rules/sales-input";
import type { OpenOrderRow } from "../server/sales-orders";

/** listOpenOrders の行に、作った人の名前を足したもの（名前は app が引く） */
export type OrderListRow = Omit<OpenOrderRow, "createdBy"> & { createdByName: string };

export function OrderList({ orders }: { orders: OrderListRow[] }) {
  // 表とカードで 1 つの選択を共有する。読み直しで消えた受注は選択から外れる（一覧にある行だけ見る）
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(() => new Set());
  const selected = orders.filter((o) => selectedIds.has(o.id));
  const bundlable = canBundle(selected);
  // まとめられない理由（得意先の混在を先に）
  const reason =
    new Set(selected.map((o) => o.partnerId)).size > 1
      ? "同じ得意先の受注だけまとめられます。"
      : selected.length > ORDER_BUNDLE_MAX
        ? `まとめられるのは ${ORDER_BUNDLE_MAX} 件までです。`
        : null;
  const reasonId = useId();

  const toggle = (id: string, on: boolean) =>
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  const check = (o: OrderListRow) => (
    <Checkbox
      checked={selectedIds.has(o.id)}
      onCheckedChange={(v) => toggle(o.id, !!v)}
      // 同じ得意先・同じ規格の受注を区別できるよう、予定日（無ければ数量）を足す
      aria-label={`${o.partnerName} ${o.label} ${o.dueDate ? formatDateSlash(o.dueDate) : o.quantityText} を選ぶ`}
    />
  );
  const actions = (o: OrderListRow) => (
    <div className="flex flex-wrap gap-2">
      <Button size="sm" render={<Link href={`/sales/new?order=${o.id}`} />}>
        販売にする
      </Button>
      <Button size="sm" variant="outline" render={<Link href={`/orders/${o.id}`} />}>
        直す
      </Button>
    </div>
  );

  return (
    <>
      {/* 件数の live region を最初の選択より前から置いておく（現れたときに読み上げさせる）。選んでいない間は見えない */}
      <div
        role={selected.length > 0 ? "region" : undefined}
        aria-label={selected.length > 0 ? "選んだ受注" : undefined}
        className={
          selected.length > 0
            ? "flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-card px-4 py-2 text-sm"
            : "sr-only"
        }
      >
        <span aria-live="polite">{selected.length > 0 ? `${selected.length} 件を選択中` : ""}</span>
        {reason && (
          <span id={reasonId} role="status">
            {reason}
          </span>
        )}
        {/* 押せないときはリンクにしない（無効のボタンでも移れてしまうため） */}
        {selected.length > 0 &&
          (bundlable ? (
            <Button size="sm" render={<Link href={`/sales/new?${selected.map((o) => `order=${o.id}`).join("&")}`} />}>
              選んだ受注を販売にする
            </Button>
          ) : (
            <Button size="sm" disabled aria-describedby={reason ? reasonId : undefined}>
              選んだ受注を販売にする
            </Button>
          ))}
      </div>
      {/* スマホは 1 件 1 枚のカード（表の横スクロールで操作が隠れないように）、広い画面は表（名前とメモは折り返して操作を見せる） */}
      <ul aria-label="受注" className="flex flex-col gap-2 md:hidden">
        {orders.map((o) => (
          <li key={o.id} className="flex flex-col gap-1 rounded-xl border bg-card p-3 text-sm">
            <div className="flex items-center justify-between gap-2 text-muted-foreground">
              <span className="flex items-center gap-2">
                {check(o)}
                <span className="tabular-nums">{o.dueDate ? formatDateSlash(o.dueDate) : ""}</span>
              </span>
              <span className="truncate">{o.createdByName}</span>
            </div>
            <div className="font-medium break-all">{o.partnerName}</div>
            <div className="break-all">{o.label}</div>
            <div className="tabular-nums">{o.quantityText}</div>
            {o.memo && <div className="break-all text-muted-foreground">{o.memo}</div>}
            <div className="pt-1">{actions(o)}</div>
          </li>
        ))}
      </ul>
      <div className="hidden rounded-xl border md:block">
        <Table aria-label="受注">
          <TableHeader>
            <TableRow>
              <TableHead>
                <span className="sr-only">選ぶ</span>
              </TableHead>
              <TableHead>予定日</TableHead>
              <TableHead>得意先</TableHead>
              <TableHead>品目：規格</TableHead>
              <TableHead className="text-right">数量</TableHead>
              <TableHead>メモ</TableHead>
              <TableHead>作った人</TableHead>
              <TableHead>操作</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {orders.map((o) => (
              <TableRow key={o.id} data-state={selectedIds.has(o.id) ? "selected" : undefined}>
                <TableCell>{check(o)}</TableCell>
                <TableCell className="tabular-nums">{o.dueDate ? formatDateSlash(o.dueDate) : ""}</TableCell>
                <TableCell className="whitespace-normal">{o.partnerName}</TableCell>
                <TableCell className="whitespace-normal">{o.label}</TableCell>
                <TableCell className="text-right tabular-nums">{o.quantityText}</TableCell>
                <TableCell className="whitespace-normal">{o.memo ?? ""}</TableCell>
                <TableCell>{o.createdByName}</TableCell>
                <TableCell>{actions(o)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </>
  );
}
