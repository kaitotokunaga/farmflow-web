"use client";

// 責務: 仕入の下書きの一覧（新しい順・仕上げる・クイックで続ける・確認して削除）。設計 2026-12-07-quick-purchase-drafts §4.3
import Link from "next/link";
import { useState, useTransition } from "react";

import { BusyOverlay } from "@/components/form/busy-overlay";
import { ConfirmDialog } from "@/components/form/confirm-dialog";
import { FormMessage } from "@/components/form/field";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { ActionResult } from "@/platform/action-result";

// server の型は components から import できないので、画面が使う形だけ受ける（listPurchaseDrafts の戻り値に作った人の名前を足したもの）
export type DraftListRow = {
  id: string;
  createdAt: Date;
  createdByName: string;
  categoryId: string;
  categoryName: string;
  partnerName: string | null;
  itemLabel: string;
  quantityText: string;
  unitPriceText: string;
};

const dateTime = new Intl.DateTimeFormat("ja-JP", {
  timeZone: "Asia/Tokyo",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
});

export function PurchaseDraftList({
  rows,
  notice,
  remove,
}: {
  rows: DraftListRow[];
  /** 仕上げ済みの下書きを開こうとして戻されたときの文言 */
  notice?: string;
  remove: (input: { id: string }) => Promise<ActionResult<void>>;
}) {
  const [target, setTarget] = useState<DraftListRow | null>(null);
  const [message, setMessage] = useState(notice);
  const [pending, startTransition] = useTransition();

  function runDelete() {
    const id = target!.id;
    setTarget(null);
    startTransition(async () => {
      const r = await remove({ id });
      setMessage(r.ok ? undefined : r.error.message);
    });
  }

  const actions = (r: DraftListRow) => (
    <div className="flex flex-wrap gap-2">
      <Button size="sm" render={<Link href={`/purchases/${r.categoryId}/new?draft=${r.id}`} />}>
        仕上げる
      </Button>
      <Button size="sm" variant="outline" render={<Link href={`/purchases/drafts/${r.id}/quick`} />}>
        クイックで続ける
      </Button>
      <Button size="sm" variant="outline" disabled={pending} onClick={() => setTarget(r)}>
        削除
      </Button>
    </div>
  );
  const empty = <p className="text-center text-sm text-muted-foreground">下書きはありません</p>;

  return (
    <div className="flex flex-col gap-4">
      <BusyOverlay show={pending} />
      <h2 className="text-base font-semibold">仕入の下書き</h2>
      <FormMessage message={message} />
      {/* スマホは 1 件 1 枚のカード（表の横スクロールで操作が隠れないように）、広い画面は表 */}
      <ul aria-label="下書き" className="flex flex-col gap-2 md:hidden">
        {rows.length === 0 && <li>{empty}</li>}
        {rows.map((r) => (
          <li key={r.id} className="flex flex-col gap-1 rounded-xl border bg-card p-3 text-sm">
            <div className="flex justify-between gap-2 text-muted-foreground">
              <span className="tabular-nums">{dateTime.format(r.createdAt)}</span>
              <span className="truncate">{r.createdByName}</span>
            </div>
            <div className="break-all">{r.categoryName}</div>
            <div className="break-all font-medium">{r.partnerName ?? ""}</div>
            <div className="break-all">{r.itemLabel}</div>
            <div className="tabular-nums">
              {r.quantityText}
              {r.unitPriceText && ` × ${r.unitPriceText}円`}
            </div>
            <div className="pt-1">{actions(r)}</div>
          </li>
        ))}
      </ul>
      <div className="hidden rounded-xl border md:block">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>作った日時</TableHead>
              <TableHead>区分</TableHead>
              <TableHead>仕入先</TableHead>
              <TableHead>品目：規格</TableHead>
              <TableHead className="text-right">数量</TableHead>
              <TableHead className="text-right">単価</TableHead>
              <TableHead>作った人</TableHead>
              <TableHead>操作</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.length === 0 && (
              <TableRow>
                <TableCell colSpan={8} className="text-center text-muted-foreground">
                  下書きはありません
                </TableCell>
              </TableRow>
            )}
            {rows.map((r) => (
              <TableRow key={r.id}>
                <TableCell className="tabular-nums">{dateTime.format(r.createdAt)}</TableCell>
                <TableCell>{r.categoryName}</TableCell>
                <TableCell>{r.partnerName ?? ""}</TableCell>
                <TableCell>{r.itemLabel}</TableCell>
                <TableCell className="text-right tabular-nums">{r.quantityText}</TableCell>
                <TableCell className="text-right tabular-nums">{r.unitPriceText}</TableCell>
                <TableCell>{r.createdByName}</TableCell>
                <TableCell>{actions(r)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      <ConfirmDialog
        open={target !== null}
        title="削除の確認"
        fact="この下書きを削除します。"
        caption="元には戻せません。"
        prompt="この下書きを削除しますか？"
        confirmLabel="削除する"
        cancelLabel="戻る"
        warning
        onConfirm={runDelete}
        onCancel={() => setTarget(null)}
      />
    </div>
  );
}
