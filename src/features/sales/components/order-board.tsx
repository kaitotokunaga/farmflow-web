// 責務: 受注ボード。上に不足の表（規格ごとの受注残・今ある・不足）、下に開いている受注の一覧（選んでまとめて販売にする。order-list）。設計 2026-12-20-sales-orders §4.3
import Link from "next/link";

import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

import { boardRowText, type BoardRow } from "../rules/order-board";
import { OrderList, type OrderListRow } from "./order-list";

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
          <OrderList orders={orders} />
        </>
      )}
    </div>
  );
}
