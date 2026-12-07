// 責務: 収穫の一覧（取引ごと・絞り込み・合計・品目：規格ごとの数量・ページ送り）。表示だけで、読み出しは app のページが行う
import Link from "next/link";
import { PlusIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDateSlash } from "@/core/date-only";
import type { DateOnly } from "@/core/primitives";
import { cn } from "@/lib/utils";
import {
  specQuantityText,
  toHarvestQuery,
  type HarvestListFilter as Filter,
  type SpecQuantityTotal,
} from "../rules/harvest-list";
import { summaryText, type ListSummary } from "../rules/purchase-list";
import { HarvestListFilter, type SpecOption } from "./harvest-list-filter";
import { EditLink, TwoLines } from "./purchase-list";

// server の型は components から import できないので、画面が使う形だけ受ける（listHarvests の戻り値が当てはまる）
type Row = {
  id: string;
  documentNumber: string;
  purchaseDate: string;
  deliveryDate: string | null;
  details: { title: string; caption: string }[];
  totalLines: string[];
};
export type HarvestListPage = { rows: Row[]; hasNext: boolean; summary: ListSummary; specTotals: SpecQuantityTotal[] };

const head = "sticky top-0 z-10 bg-background";

export function HarvestList({
  today,
  filter,
  categories,
  specs,
  page,
}: {
  today: DateOnly;
  filter: Filter;
  categories: { id: string; name: string }[];
  /** 区分 ID → その区分の品目：規格 */
  specs: Record<string, SpecOption[]>;
  page: HarvestListPage;
}) {
  const base = "/harvests";
  const href = (f: Partial<Filter>) => `${base}?${toHarvestQuery({ ...filter, ...f }, today)}`;
  // 詳細から戻ったときに条件を残すため、今の条件を詳細へ渡す
  const listQuery = toHarvestQuery(filter, today);
  const detail = (id: string) => `${base}/${id}${listQuery ? `?list=${encodeURIComponent(listQuery)}` : ""}`;
  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-2">
        <h2 className="flex-1 text-base font-semibold">収穫</h2>
        <Button size="sm" render={<Link href={`${base}/new`} />}>
          <PlusIcon />
          新規
        </Button>
      </div>
      <HarvestListFilter today={today} filter={filter} categories={categories} specs={specs} />
      {/* 見出しを固定するため、縦のスクロールはこの枠で持つ（表の既定の枠は横だけ） */}
      <div className="max-h-[70svh] overflow-auto rounded-xl border [&>[data-slot=table-container]]:overflow-visible">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className={head}>収穫番号</TableHead>
              <TableHead className={head}>収穫日</TableHead>
              <TableHead className={head}>納品日</TableHead>
              <TableHead className={head}>詳細</TableHead>
              <TableHead className={cn(head, "text-right")}>合計</TableHead>
              <TableHead className={cn(head, "w-12")} />
            </TableRow>
          </TableHeader>
          <TableBody>
            {page.rows.length === 0 && (
              <TableRow>
                <TableCell colSpan={6} className="text-center text-muted-foreground">
                  条件に合う収穫はありません
                </TableCell>
              </TableRow>
            )}
            {page.rows.map((r) => (
              <TableRow key={r.id} className="align-top">
                <TableCell className="tabular-nums">{r.documentNumber}</TableCell>
                <TableCell className="tabular-nums">{formatDateSlash(r.purchaseDate)}</TableCell>
                <TableCell className="tabular-nums">{r.deliveryDate ? formatDateSlash(r.deliveryDate) : ""}</TableCell>
                <TableCell className="min-w-24 whitespace-normal">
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
                  <EditLink href={detail(r.id)} documentNumber={r.documentNumber} />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      <div className="flex flex-wrap items-start gap-2">
        <div className="flex flex-col gap-2">
          <p
            role="status"
            aria-label="合計"
            className="w-fit rounded-lg bg-amount px-3 py-1.5 text-sm text-amount-foreground tabular-nums"
          >
            {summaryText(page.summary)}
          </p>
          {page.specTotals.length > 0 && (
            <ul aria-label="品目：規格ごとの数量" className="flex flex-wrap gap-x-4 gap-y-1 text-sm tabular-nums">
              {page.specTotals.map((t, i) => (
                <li key={i}>{specQuantityText(t)}</li>
              ))}
            </ul>
          )}
        </div>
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
