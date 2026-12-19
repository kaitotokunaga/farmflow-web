// 責務: 受注ボード。上に不足の表（規格ごとの受注残・今ある・不足）、下に開いている受注の一覧（スマホはカード）。設計 2026-12-20-sales-orders §4.3
import Link from "next/link";

import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDateSlash } from "@/core/date-only";

import { boardRowText, type BoardRow } from "../rules/order-board";
import type { OpenOrderRow } from "../server/sales-orders";

/** listOpenOrders の行に、作った人の名前を足したもの（名前は app が引く） */
export type OrderListRow = Omit<OpenOrderRow, "createdBy"> & { createdByName: string };

export function OrderBoard({
  board,
  orders,
  notice,
}: {
  board: { rows: BoardRow[]; undecided: number };
  orders: OrderListRow[];
  /** 済み・区分の停止で販売にできずに戻されたときの文言 */
  notice?: string;
}) {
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
    <div className="flex flex-col gap-4">
      {notice && (
        <p role="status" className="rounded-lg border bg-notice px-4 py-2 text-sm text-notice-foreground">
          {notice}
        </p>
      )}
      {orders.length === 0 ? (
        <div className="flex flex-col items-center gap-3 py-8">
          <p className="text-sm text-muted-foreground">受注はありません。</p>
          <Button render={<Link href="/orders/new" />}>＋受注</Button>
        </div>
      ) : (
        <>
          {/* 開いている受注があれば、表（数量のある受注）か数量未定の件数のどちらかは出る。全部数量未定なら表は出さない */}
          <h2 className="text-base font-semibold">不足</h2>
          {board.rows.length > 0 && (
            <div className="rounded-xl border">
              <Table aria-label="不足">
                <TableHeader>
                  <TableRow>
                    <TableHead>品目：規格</TableHead>
                    <TableHead className="text-right">受注残</TableHead>
                    <TableHead className="text-right">今ある</TableHead>
                    <TableHead className="text-right">不足</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {board.rows.map((r) => {
                    const t = boardRowText(r);
                    return (
                      <TableRow key={r.specId}>
                        {/* スマホの幅で横にはみ出さないよう、名前は折り返す */}
                        <TableCell className="whitespace-normal break-all">{r.label}</TableCell>
                        <TableCell className="text-right tabular-nums">{t.ordered}</TableCell>
                        <TableCell className="text-right tabular-nums">{t.onHand}</TableCell>
                        <TableCell className={r.shortage ? "text-right font-semibold tabular-nums" : "text-right"}>
                          {r.shortage ? `${t.shortage} ⚠` : t.shortage}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          )}
          {board.undecided > 0 && <p className="text-sm text-muted-foreground">数量未定の受注 {board.undecided} 件</p>}

          <h2 className="text-base font-semibold">受注の一覧</h2>
          {/* スマホは 1 件 1 枚のカード（表の横スクロールで操作が隠れないように）、広い画面は表（名前とメモは折り返して操作を見せる） */}
          <ul aria-label="受注" className="flex flex-col gap-2 md:hidden">
            {orders.map((o) => (
              <li key={o.id} className="flex flex-col gap-1 rounded-xl border bg-card p-3 text-sm">
                <div className="flex justify-between gap-2 text-muted-foreground">
                  <span className="tabular-nums">{o.dueDate ? formatDateSlash(o.dueDate) : ""}</span>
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
                  <TableRow key={o.id}>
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
      )}
    </div>
  );
}
