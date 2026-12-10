// 責務: 最小の販売一覧（販売日で 1 か月分・新しい順。設計 §5.1）。表示だけで、読み出しは app のページが行う
import Link from "next/link";
import { PencilIcon, PlusIcon } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { addMonths, formatDateSlash } from "@/core/date-only";
import { cn } from "@/lib/utils";

import type { SalesDocumentRow } from "../server/sales-list";

const head = "sticky top-0 z-10 bg-background";

export const ShippingBadge = ({ status }: { status: "pending" | "shipped" }) => (
  <Badge variant={status === "shipped" ? "secondary" : "outline"} className="w-14">
    {status === "shipped" ? "出荷済" : "未出荷"}
  </Badge>
);

export function SalesList({
  month,
  page,
  rows,
  hasNext,
}: {
  /** YYYY-MM */
  month: string;
  page: number;
  rows: SalesDocumentRow[];
  hasNext: boolean;
}) {
  const shift = (n: number) => addMonths(`${month}-01`, n).slice(0, 7);
  const href = (m: string, p = 1) => `/sales?month=${m}${p > 1 ? `&page=${p}` : ""}`;
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline" size="sm" render={<Link href={href(shift(-1))} />}>
          前の月
        </Button>
        <h2 className="px-2 text-base font-semibold tabular-nums">{month.replace("-", "/")}</h2>
        <Button variant="outline" size="sm" render={<Link href={href(shift(1))} />}>
          次の月
        </Button>
        <div className="ml-auto">
          <Button size="sm" render={<Link href="/sales/new" />}>
            <PlusIcon />
            新規
          </Button>
        </div>
      </div>
      <div className="max-h-[70svh] overflow-auto rounded-xl border [&>[data-slot=table-container]]:overflow-visible">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className={head}>販売番号</TableHead>
              <TableHead className={head}>販売日</TableHead>
              <TableHead className={head}>得意先</TableHead>
              <TableHead className={cn(head, "text-right")}>合計</TableHead>
              <TableHead className={head}>出荷</TableHead>
              <TableHead className={head}>算入</TableHead>
              <TableHead className={cn(head, "w-12")} />
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.length === 0 && (
              <TableRow>
                <TableCell colSpan={7} className="text-center text-muted-foreground">
                  この月の販売はありません
                </TableCell>
              </TableRow>
            )}
            {rows.map((r) => (
              <TableRow key={r.id} className="align-top">
                <TableCell className="tabular-nums">{r.documentNumber}</TableCell>
                <TableCell className="tabular-nums">{formatDateSlash(r.salesDate)}</TableCell>
                <TableCell className="min-w-24 whitespace-normal">{r.customerName}</TableCell>
                <TableCell className="text-right tabular-nums">
                  {r.totalLines.map((t) => (
                    <div key={t}>{t}</div>
                  ))}
                </TableCell>
                <TableCell>
                  <ShippingBadge status={r.shippingStatus} />
                </TableCell>
                <TableCell>
                  <Badge variant={r.invoiced ? "secondary" : "outline"} className="w-14">
                    {r.invoiced ? "算入済" : "未算入"}
                  </Badge>
                </TableCell>
                <TableCell>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`${r.documentNumber} の詳細`}
                    render={<Link href={`/sales/${r.id}`} />}
                  >
                    <PencilIcon />
                  </Button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      {(page > 1 || hasNext) && (
        <div className="ml-auto flex items-center gap-2">
          {page > 1 && (
            <Button variant="outline" size="sm" render={<Link href={href(month, page - 1)} />}>
              前のページ
            </Button>
          )}
          <span className="tabular-nums">{page}</span>
          {hasNext && (
            <Button variant="outline" size="sm" render={<Link href={href(month, page + 1)} />}>
              次のページ
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
