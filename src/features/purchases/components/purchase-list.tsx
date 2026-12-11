// 責務: 仕入の一覧（区分ごと。明細ごと⇄取引ごと・絞り込み・合計・ページ送り）。表示だけで、読み出しは app のページが行う
import Link from "next/link";
import { ArrowRightLeftIcon, PencilIcon, PlusIcon } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDateSlash } from "@/core/date-only";
import type { DateOnly } from "@/core/primitives";
import { cn } from "@/lib/utils";
import { WEIGHT_STATUS_LABEL, type WeightStatus } from "../rules/purchase-amounts";
import { periodPreset, summaryText } from "@/core/list-query";
import { toListQuery, type PurchaseListFilter as Filter } from "../rules/purchase-list";
import { toFlowQuery } from "../rules/supplier-flow";
import type { ListPage, PurchaseDocumentRow, PurchaseLineRow } from "../server/purchase-list";
import { PurchaseListFilter } from "./purchase-list-filter";

type Page<V, R> = ListPage<R> & { view: V };
export type PurchaseListPage = Page<"documents", PurchaseDocumentRow> | Page<"lines", PurchaseLineRow>;

const head = "sticky top-0 z-10 bg-background";
// 操作の列は右に固定して、横にはみ出しても開けるようにする（行の hover の色も合わせる）
const edge = "sticky right-0 bg-background group-hover/row:bg-muted";
// 名前・品目は折り返して、金額とバッジを画面に収める
const wrap = "min-w-24 whitespace-normal";

function WeightBadge({ status }: { status: WeightStatus }) {
  if (status === "not_applicable") return <span className="inline-flex w-28 justify-center">-</span>;
  return (
    <Badge
      variant={status === "confirmed" ? "secondary" : "outline"}
      className={cn("w-28", status === "unconfirmed" && "border-notice-border bg-notice text-notice-foreground")}
    >
      {WEIGHT_STATUS_LABEL[status]}
    </Badge>
  );
}

const SettledBadge = ({ settled }: { settled: boolean }) =>
  settled ? (
    <Badge variant="secondary" className="w-14">
      算入済
    </Badge>
  ) : (
    <Badge variant="outline" className="w-14">
      未算入
    </Badge>
  );

export const TwoLines = ({ title, caption }: { title: string; caption: string }) => (
  <div>
    <div>{title}</div>
    {caption && <div className="text-xs text-muted-foreground">{caption}</div>}
  </div>
);

export function EditLink({ href, documentNumber }: { href: string; documentNumber: string }) {
  return (
    <Button variant="ghost" size="icon-sm" aria-label={`${documentNumber} の詳細`} render={<Link href={href} />}>
      <PencilIcon />
    </Button>
  );
}

function Empty({ cols }: { cols: number }) {
  return (
    <TableRow>
      <TableCell colSpan={cols} className="text-center text-muted-foreground">
        条件に合う仕入はありません
      </TableCell>
    </TableRow>
  );
}

function LineTable({ detail, rows }: { detail: (id: string) => string; rows: PurchaseLineRow[] }) {
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead className={head}>仕入日</TableHead>
          <TableHead className={head}>仕入先</TableHead>
          <TableHead className={head}>品目・規格</TableHead>
          <TableHead className={head}>数量</TableHead>
          <TableHead className={cn(head, "text-right")}>単価</TableHead>
          <TableHead className={cn(head, "text-right")}>金額</TableHead>
          <TableHead className={head}>状態</TableHead>
          <TableHead className={cn(head, "right-0 z-20 w-12")} />
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.length === 0 && <Empty cols={8} />}
        {rows.map((r) => (
          <TableRow key={r.id} className="group/row">
            <TableCell className="tabular-nums">{formatDateSlash(r.purchaseDate)}</TableCell>
            <TableCell className={wrap}>{r.partnerName ?? ""}</TableCell>
            <TableCell className={wrap}>{r.itemLabel}</TableCell>
            <TableCell className={cn(wrap, "tabular-nums")}>{r.caption}</TableCell>
            <TableCell className="text-right tabular-nums">{r.unitPrice}</TableCell>
            <TableCell className="text-right tabular-nums">{r.amount}</TableCell>
            <TableCell>
              <div className="flex items-center gap-1">
                <WeightBadge status={r.weightStatus} />
                <SettledBadge settled={r.settled} />
              </div>
            </TableCell>
            <TableCell className={edge}>
              <div className="flex">
                <EditLink href={detail(r.documentId)} documentNumber={r.documentNumber} />
                {/* 未確定を片付ける入口。仕入先ごとの流れをその仕入先・品目・仕入日の月で開く */}
                {r.flow && (
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`${r.documentNumber} を仕入先ごとの流れで開く`}
                    render={
                      <Link
                        href={`/purchases/flow?${toFlowQuery({ ...r.flow, ...periodPreset(r.purchaseDate, 0) })}`}
                      />
                    }
                  >
                    <ArrowRightLeftIcon />
                  </Button>
                )}
              </div>
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

function DocumentTable({ detail, rows }: { detail: (id: string) => string; rows: PurchaseDocumentRow[] }) {
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead className={head}>仕入番号</TableHead>
          <TableHead className={head}>仕入日</TableHead>
          <TableHead className={head}>納品日</TableHead>
          <TableHead className={head}>仕入先</TableHead>
          <TableHead className={head}>詳細</TableHead>
          <TableHead className={cn(head, "text-right")}>合計</TableHead>
          <TableHead className={head}>重量</TableHead>
          <TableHead className={head}>算入</TableHead>
          <TableHead className={cn(head, "right-0 z-20 w-12")} />
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.length === 0 && <Empty cols={9} />}
        {rows.map((r) => (
          <TableRow key={r.id} className="group/row align-top">
            <TableCell className="tabular-nums">{r.documentNumber}</TableCell>
            <TableCell className="tabular-nums">{formatDateSlash(r.purchaseDate)}</TableCell>
            <TableCell className="tabular-nums">{r.deliveryDate ? formatDateSlash(r.deliveryDate) : ""}</TableCell>
            <TableCell className={wrap}>
              <TwoLines title={r.partnerName ?? ""} caption={r.partnerDetail} />
            </TableCell>
            <TableCell className={wrap}>
              <div className="flex flex-col gap-1">
                {r.details.map((d, i) => (
                  <TwoLines key={i} title={d.title} caption={d.caption} />
                ))}
              </div>
            </TableCell>
            <TableCell className="text-right tabular-nums">
              {r.totalLines.map((t) => (
                <div key={t}>{t}</div>
              ))}
            </TableCell>
            <TableCell>
              <WeightBadge status={r.weightStatus} />
            </TableCell>
            <TableCell>
              <SettledBadge settled={r.settled} />
            </TableCell>
            <TableCell className={edge}>
              <EditLink href={detail(r.id)} documentNumber={r.documentNumber} />
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

export function PurchaseList({
  categoryId,
  today,
  filter,
  suppliers,
  page,
}: {
  categoryId: string;
  today: DateOnly;
  filter: Filter;
  suppliers: { id: string; name: string }[];
  page: PurchaseListPage;
}) {
  const base = `/purchases/${categoryId}`;
  const href = (f: Partial<Filter>) => `${base}?${toListQuery({ ...filter, ...f }, today)}`;
  // 詳細から戻ったときに条件を残すため、今の条件を詳細へ渡す
  const listQuery = toListQuery(filter, today);
  const detail = (id: string) => `${base}/${id}${listQuery ? `?list=${encodeURIComponent(listQuery)}` : ""}`;
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <nav aria-label="表示" className="inline-flex rounded-lg border p-0.5">
          {(
            [
              ["lines", "明細ごと"],
              ["documents", "取引ごと"],
            ] as const
          ).map(([view, label]) => (
            <Button
              key={view}
              size="sm"
              variant={filter.view === view ? "secondary" : "ghost"}
              aria-current={filter.view === view ? "page" : undefined}
              render={<Link href={href({ view, page: 1 })} />}
            >
              {label}
            </Button>
          ))}
        </nav>
        <div className="ml-auto">
          <Button size="sm" render={<Link href={`${base}/new`} />}>
            <PlusIcon />
            新規
          </Button>
        </div>
      </div>
      <PurchaseListFilter today={today} filter={filter} suppliers={suppliers} />
      {/* 見出しを固定するため、縦のスクロールはこの枠で持つ（表の既定の枠は横だけ） */}
      <div className="max-h-[70svh] overflow-auto rounded-xl border [&>[data-slot=table-container]]:overflow-visible">
        {page.view === "documents" ? (
          <DocumentTable detail={detail} rows={page.rows} />
        ) : (
          <LineTable detail={detail} rows={page.rows} />
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <p
          role="status"
          aria-label="合計"
          className="rounded-lg bg-amount px-3 py-1.5 text-sm text-amount-foreground tabular-nums"
        >
          {summaryText(page.summary)}
        </p>
        {(filter.page > 1 || page.hasNext) && (
          <div className="ml-auto flex items-center gap-2">
            {filter.page > 1 && (
              <Button variant="outline" size="sm" render={<Link href={href({ page: filter.page - 1 })} />}>
                前のページ
              </Button>
            )}
            <span className="tabular-nums">{filter.page}</span>
            {page.hasNext && (
              <Button variant="outline" size="sm" render={<Link href={href({ page: filter.page + 1 })} />}>
                次のページ
              </Button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
