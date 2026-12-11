// 責務: 販売の一覧（明細ごと⇄取引ごと・絞り込み・合計・ページ送り）。表示だけで、読み出しは app のページが行う
import Link from "next/link";
import { PencilIcon, PlusIcon } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDateSlash } from "@/core/date-only";
import { summaryText } from "@/core/list-query";
import type { DateOnly } from "@/core/primitives";
import { cn } from "@/lib/utils";
import type { ActionResult } from "@/platform/action-result";
import { toSalesListQuery, type ShippingStatus, type SalesListFilter as Filter } from "../rules/sales-list";
import type { ListPage, SalesDocumentRow, SalesLineRow } from "../server/sales-list";
import { SalesListFilter } from "./sales-list-filter";
import { ShippingSelect } from "./shipping-badge";

type Page<V, R> = ListPage<R> & { view: V };
export type SalesListPage = Page<"documents", SalesDocumentRow> | Page<"lines", SalesLineRow>;
type SetShipping = (input: {
  id: string;
  version: number;
  status: ShippingStatus;
}) => Promise<ActionResult<{ version: number }>>;

const head = "sticky top-0 z-10 bg-background";
// 操作の列は右に固定して、横にはみ出しても開けるようにする（行の hover の色も合わせる）
const edge = "sticky right-0 bg-background group-hover/row:bg-muted";
// 名前・品目は折り返して、金額とバッジを画面に収める
const wrap = "min-w-24 whitespace-normal";

const InvoicedBadge = ({ invoiced }: { invoiced: boolean }) => (
  <Badge variant={invoiced ? "secondary" : "outline"} className="w-14">
    {invoiced ? "算入済" : "未算入"}
  </Badge>
);

const TwoLines = ({ title, caption }: { title: string; caption: string | null }) => (
  <div>
    <div>{title}</div>
    {caption && <div className="text-xs text-muted-foreground">{caption}</div>}
  </div>
);

function EditLink({ href, label }: { href: string; label: string }) {
  return (
    <Button variant="ghost" size="icon-sm" aria-label={`${label} の詳細`} render={<Link href={href} />}>
      <PencilIcon />
    </Button>
  );
}

function Empty({ cols }: { cols: number }) {
  return (
    <TableRow>
      <TableCell colSpan={cols} className="text-center text-muted-foreground">
        条件に合う販売はありません
      </TableCell>
    </TableRow>
  );
}

function LineTable({
  detail,
  rows,
  setShipping,
}: {
  detail: (id: string, lineId?: string) => string;
  rows: SalesLineRow[];
  setShipping: SetShipping;
}) {
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead className={head}>販売日</TableHead>
          <TableHead className={head}>得意先</TableHead>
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
        {rows.length === 0 && <Empty cols={9} />}
        {rows.map((r) => (
          <TableRow key={r.id} className="group/row">
            <TableCell className="tabular-nums">{formatDateSlash(r.salesDate)}</TableCell>
            <TableCell className={wrap}>{r.customerName}</TableCell>
            <TableCell className={wrap}>{r.supplier}</TableCell>
            <TableCell className={wrap}>{r.title}</TableCell>
            <TableCell className={cn(wrap, "tabular-nums")}>{r.caption}</TableCell>
            <TableCell className="text-right tabular-nums">
              <div>{r.unitPrice}</div>
              {r.surcharge && <div className="text-xs text-muted-foreground">{r.surcharge}</div>}
            </TableCell>
            <TableCell className="text-right tabular-nums">{r.amount}</TableCell>
            <TableCell>
              <div className="flex items-center gap-1">
                <ShippingSelect
                  id={r.documentId}
                  version={r.version}
                  status={r.shippingStatus}
                  disabled={r.invoiced}
                  setShipping={setShipping}
                />
                <InvoicedBadge invoiced={r.invoiced} />
              </div>
            </TableCell>
            <TableCell className={edge}>
              <EditLink href={detail(r.documentId, r.id)} label={r.title} />
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

function DocumentTable({
  detail,
  rows,
  setShipping,
}: {
  detail: (id: string, lineId?: string) => string;
  rows: SalesDocumentRow[];
  setShipping: SetShipping;
}) {
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead className={head}>販売番号</TableHead>
          <TableHead className={head}>販売日</TableHead>
          <TableHead className={head}>得意先</TableHead>
          <TableHead className={head}>詳細</TableHead>
          <TableHead className={cn(head, "text-right")}>合計</TableHead>
          <TableHead className={head}>出荷</TableHead>
          <TableHead className={head}>算入</TableHead>
          <TableHead className={cn(head, "right-0 z-20 w-12")} />
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.length === 0 && <Empty cols={8} />}
        {rows.map((r) => (
          <TableRow key={r.id} className="group/row align-top">
            <TableCell className="tabular-nums">{r.documentNumber}</TableCell>
            <TableCell className="tabular-nums">{formatDateSlash(r.salesDate)}</TableCell>
            <TableCell className={wrap}>
              <TwoLines title={r.customerName} caption={r.customerDetail} />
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
              <ShippingSelect
                id={r.id}
                version={r.version}
                status={r.shippingStatus}
                disabled={r.invoiced}
                setShipping={setShipping}
              />
            </TableCell>
            <TableCell>
              <InvoicedBadge invoiced={r.invoiced} />
            </TableCell>
            <TableCell className={edge}>
              <EditLink href={detail(r.id)} label={r.documentNumber} />
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

export function SalesList({
  today,
  filter,
  customers,
  page,
  setShipping,
}: {
  today: DateOnly;
  filter: Filter;
  customers: { id: string; name: string }[];
  page: SalesListPage;
  setShipping: SetShipping;
}) {
  const href = (f: Partial<Filter>) => `/sales?${toSalesListQuery({ ...filter, ...f }, today)}`;
  // 詳細から戻ったときに条件を残すため、今の条件を詳細へ渡す
  const listQuery = toSalesListQuery(filter, today);
  const detail = (id: string, lineId?: string) => {
    const p = new URLSearchParams();
    if (lineId) p.set("line", lineId);
    if (listQuery) p.set("list", listQuery);
    const q = p.toString();
    return `/sales/${id}${q ? `?${q}` : ""}`;
  };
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
          <Button size="sm" render={<Link href="/sales/new" />}>
            <PlusIcon />
            新規
          </Button>
        </div>
      </div>
      <SalesListFilter today={today} filter={filter} customers={customers} />
      {/* 見出しを固定するため、縦のスクロールはこの枠で持つ（表の既定の枠は横だけ） */}
      <div className="max-h-[70svh] overflow-auto rounded-xl border [&>[data-slot=table-container]]:overflow-visible">
        {page.view === "documents" ? (
          <DocumentTable detail={detail} rows={page.rows} setShipping={setShipping} />
        ) : (
          <LineTable detail={detail} rows={page.rows} setShipping={setShipping} />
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
