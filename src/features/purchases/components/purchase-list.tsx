// 責務: 仕入の一覧（区分ごと・月ごと）。前後の月・新規・行から詳細・ページ送り。表示だけで、読み出しは app のページが行う
import Link from "next/link";
import { ChevronLeftIcon, ChevronRightIcon, PencilIcon, PlusIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { WEIGHT_STATUS_LABEL } from "../rules/purchase-amounts";

// 型は rules の値から引けないため、server の型は index 経由でなく形だけ受ける
type Row = {
  id: string;
  documentNumber: string;
  purchaseDate: string;
  partnerName: string | null;
  totalLines: string[];
  weightStatus: keyof typeof WEIGHT_STATUS_LABEL;
  settled: boolean;
};

export function PurchaseList({
  categoryId,
  month,
  prevMonth,
  nextMonth,
  page,
  hasNext,
  rows,
}: {
  categoryId: string;
  month: string;
  prevMonth: string;
  nextMonth: string;
  page: number;
  hasNext: boolean;
  rows: Row[];
}) {
  const base = `/purchases/${categoryId}`;
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="ml-auto flex items-center gap-2">
          <Button variant="outline" size="sm" render={<Link href={`${base}?month=${prevMonth}`} />}>
            <ChevronLeftIcon />
            前の月
          </Button>
          <span className="min-w-20 text-center tabular-nums">{month.replace("-", "年")}月</span>
          <Button variant="outline" size="sm" render={<Link href={`${base}?month=${nextMonth}`} />}>
            次の月
            <ChevronRightIcon />
          </Button>
          <Button size="sm" render={<Link href={`${base}/new`} />}>
            <PlusIcon />
            新規
          </Button>
        </div>
      </div>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>仕入番号</TableHead>
            <TableHead>仕入日</TableHead>
            <TableHead>仕入先</TableHead>
            <TableHead className="text-right">合計</TableHead>
            <TableHead>重量ステータス</TableHead>
            <TableHead>算入ステータス</TableHead>
            <TableHead className="w-12" />
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.length === 0 && (
            <TableRow>
              <TableCell colSpan={7} className="text-center text-muted-foreground">
                この月の仕入はありません
              </TableCell>
            </TableRow>
          )}
          {rows.map((r) => (
            <TableRow key={r.id}>
              <TableCell>{r.documentNumber}</TableCell>
              <TableCell>{r.purchaseDate}</TableCell>
              <TableCell>{r.partnerName ?? ""}</TableCell>
              <TableCell className="text-right tabular-nums">
                {r.totalLines.map((t) => (
                  <div key={t}>{t}</div>
                ))}
              </TableCell>
              <TableCell>{WEIGHT_STATUS_LABEL[r.weightStatus]}</TableCell>
              <TableCell>{r.settled ? "算入済" : "未算入"}</TableCell>
              <TableCell>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`${r.documentNumber} の詳細`}
                  render={<Link href={`${base}/${r.id}`} />}
                >
                  <PencilIcon />
                </Button>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {(page > 1 || hasNext) && (
        <div className="flex items-center justify-center gap-2">
          {page > 1 && (
            <Button variant="outline" size="sm" render={<Link href={`${base}?month=${month}&page=${page - 1}`} />}>
              前のページ
            </Button>
          )}
          <span className="tabular-nums">{page}</span>
          {hasNext && (
            <Button variant="outline" size="sm" render={<Link href={`${base}?month=${month}&page=${page + 1}`} />}>
              次のページ
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
