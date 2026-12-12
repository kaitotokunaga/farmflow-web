// 責務: 在庫変化ログの中身（上の絞り込み・数量行と棒・種別の切り替え・動きの表・さらに表示）。設計 2026-12-12 §5.3
import Link from "next/link";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDateSlash } from "@/core/date-only";
import { Decimal } from "@/core/decimal";
import { cn } from "@/lib/utils";
import {
  inventoryHref,
  LOG_MAX,
  LOG_PAGE,
  type InventoryFilter,
  type InventoryLogQuery,
  type LogKind,
} from "../rules/inventory-query";
import {
  auxDeltaText,
  auxRemainLine,
  documentHref,
  EXCLUDED_LABEL,
  MOVEMENT_KIND_LABEL,
  quantityDelta,
  quantityLine,
} from "../rules/inventory-text";
import type { InventoryFilterOptions } from "../server/inventory-cards";
import type { InventoryLog } from "../server/inventory-log";
import { StockMeter } from "./inventory-card";
import { LogDialogFrame, LogFilter } from "./inventory-log-controls";
import { StocktakeEditButton, type StocktakeActions } from "./stocktake-dialog";

const KINDS: [LogKind | null, string][] = [
  [null, "すべて"],
  ["purchase", "仕入"],
  ["sales", "販売"],
  ["stocktake", "棚卸"],
];

const head = "sticky top-0 z-10 bg-background";
const dash = (v: string | null) => v || "—";

export function InventoryLogDialog({
  filter,
  log,
  data,
  options,
  actions,
}: {
  filter: InventoryFilter;
  log: InventoryLogQuery;
  data: InventoryLog;
  options: InventoryFilterOptions;
  actions: StocktakeActions;
}) {
  const href = (next: Partial<InventoryLogQuery>) => inventoryHref(filter, { ...log, ...next });
  const h = data.header;
  const auxRemain = auxRemainLine(h.aux);
  return (
    <LogDialogFrame closeHref={inventoryHref(filter, null)}>
      <LogFilter filter={filter} log={log} options={options} customers={data.customers} split={h.split} />
      <div className="flex flex-col gap-2 rounded-lg border p-3">
        {/* WinUI 版と同じく、数量と付帯残は別の行 */}
        <p className="tabular-nums">{quantityLine(h.quantity, h.unitName, [])}</p>
        {auxRemain && <p className="text-sm tabular-nums text-muted-foreground">{auxRemain}</p>}
        <StockMeter
          bar={h.bar}
          label={log.supplierId || log.specId ? `${h.itemName} 全体に対する割合` : `${h.itemName} の在庫の量`}
        />
      </div>
      <nav aria-label="種別" className="inline-flex w-fit rounded-lg border p-0.5">
        {KINDS.map(([kind, label]) => (
          <Button
            key={label}
            size="sm"
            variant={log.kind === kind ? "secondary" : "ghost"}
            aria-current={log.kind === kind ? "page" : undefined}
            render={<Link href={href({ kind, limit: LOG_PAGE })} scroll={false} />}
          >
            {label}
          </Button>
        ))}
      </nav>
      {/* 見出しを固定するため、縦のスクロールはこの枠で持つ（表の既定の枠は横だけ） */}
      <div className="min-h-0 flex-1 overflow-auto rounded-lg border [&>[data-slot=table-container]]:overflow-visible">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className={head}>日付</TableHead>
              <TableHead className={head}>種別</TableHead>
              <TableHead className={head}>仕入先</TableHead>
              <TableHead className={head}>得意先</TableHead>
              <TableHead className={head}>規格</TableHead>
              <TableHead className={cn(head, "text-right")}>増減</TableHead>
              <TableHead className={head}>付帯増減</TableHead>
              <TableHead className={head}>メモ</TableHead>
              <TableHead className={head}>摘要</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {data.rows.length === 0 && (
              <TableRow>
                <TableCell colSpan={9} className="text-center text-muted-foreground">
                  条件に合う動きはありません
                </TableCell>
              </TableRow>
            )}
            {data.rows.map((r) => {
              const link = documentHref(r);
              return (
                <TableRow key={r.key}>
                  <TableCell className="tabular-nums">{formatDateSlash(r.bizDate)}</TableCell>
                  <TableCell>{MOVEMENT_KIND_LABEL[r.kind]}</TableCell>
                  <TableCell>{dash(r.supplierName)}</TableCell>
                  <TableCell>{dash(r.customerName)}</TableCell>
                  <TableCell>{dash(r.specLabel)}</TableCell>
                  <TableCell className="text-right tabular-nums">
                    {/* 数えない動きは元の量を出さない */}
                    {quantityDelta(r.excluded ? Decimal.ZERO : r.quantity, h.unitName)}
                  </TableCell>
                  <TableCell className="tabular-nums">{auxDeltaText(r.auxDelta)}</TableCell>
                  <TableCell className="min-w-24 whitespace-normal">{dash(r.memo?.trim() || null)}</TableCell>
                  <TableCell>
                    <span className="flex items-center gap-2">
                      {r.adjustmentId ? (
                        // 棚卸の行は摘要から修正のダイアログ
                        <StocktakeEditButton id={r.adjustmentId} label={r.summary} actions={actions} />
                      ) : link ? (
                        <Link href={link} className="underline-offset-4 hover:underline">
                          {r.summary}
                        </Link>
                      ) : (
                        r.summary
                      )}
                      {r.excluded && <Badge variant="outline">{EXCLUDED_LABEL[r.excluded]}</Badge>}
                    </span>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>
      {data.hasMore &&
        (log.limit + LOG_PAGE <= LOG_MAX ? (
          <Button
            variant="outline"
            className="w-fit"
            render={<Link href={href({ limit: log.limit + LOG_PAGE })} scroll={false} />}
          >
            さらに表示
          </Button>
        ) : (
          <p className="text-sm text-muted-foreground">{LOG_MAX.toLocaleString("ja-JP")} 件まで表示しています</p>
        ))}
    </LogDialogFrame>
  );
}
