"use client";

// 責務: 請求／支払の詳細の相殺情報のカード（設計 §6.1・§4.4、WinUI Detail.xaml:442-464・Detail.xaml.cs:2104-2245）。行を開くと相殺内容と［取り消す］
import { ChevronDownIcon, ChevronRightIcon } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";

import { BusyOverlay } from "@/components/form/busy-overlay";
import { ConfirmDialog } from "@/components/form/confirm-dialog";
import { Button } from "@/components/ui/button";
import { formatYen } from "@/core/decimal";
import type { ActionResult } from "@/platform/action-result";

import { CASH_MESSAGES } from "../rules/cash";
import {
  cancelOffsetCopy,
  counterpartDetailHref,
  OFFSET_COPY,
  offsetDetailLines,
  offsetErrorCopy,
} from "../rules/offsets";
import type { Side } from "../rules/settlement-close";
import type { OffsetCardRow } from "../server/settlement-forms";

const REASON_ID = "offset-select-reason";

export function OffsetCard({
  side,
  rows,
  ownClearingAmount,
  canSelect,
  canCancel,
  saved,
  note,
  onSelect,
  cancel,
}: {
  side: Side;
  rows: readonly OffsetCardRow[];
  ownClearingAmount: number;
  /** ［選択］を押せるか（未確定の支払・直しかけでは押せない） */
  canSelect: boolean;
  /** ［取り消す］を押せるか（直しかけでは押せない） */
  canCancel: boolean;
  /** false は新規（ヒントを出す） */
  saved: boolean;
  /** 押せない理由 */
  note?: string | null;
  onSelect: () => void;
  cancel: (offsetId: string) => Promise<ActionResult<{ version: number }>>;
}) {
  const router = useRouter();
  const [expanded, setExpanded] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function runCancel() {
    const offsetId = confirming!;
    setConfirming(null);
    startTransition(async () => {
      const r = await cancel(offsetId);
      if (r.ok) return;
      const e = offsetErrorCopy("cancel", r.error);
      toast.error(e.title, { description: e.description });
      // 衝突・取消済は読み直す（refreshOnOk は失敗では読み直さない）
      if (r.error.code === "conflict" || r.error.message === CASH_MESSAGES.alreadyCancelled) router.refresh();
    });
  }

  return (
    <section aria-label={OFFSET_COPY.cardTitle} className="flex flex-col gap-2 rounded-xl border bg-card p-4">
      <BusyOverlay show={pending} label={cancelOffsetCopy.busy} />
      <div className="flex items-center gap-2">
        <h3 className="flex-1 font-semibold">{OFFSET_COPY.cardTitle}</h3>
        {/* 名前は「相殺を選択」（対象取引の［選択］と分ける） */}
        <Button
          type="button"
          aria-label={`相殺を${OFFSET_COPY.select}`}
          variant="outline"
          size="sm"
          disabled={!saved || !canSelect || pending}
          aria-describedby={!saved || note ? REASON_ID : undefined}
          onClick={onSelect}
        >
          {OFFSET_COPY.select}
        </Button>
      </div>
      {!saved ? (
        <p id={REASON_ID} className="py-2 text-sm text-muted-foreground">
          {OFFSET_COPY.newHint}
        </p>
      ) : (
        <>
          {note && (
            <p id={REASON_ID} className="text-sm whitespace-pre-wrap text-muted-foreground">
              {note}
            </p>
          )}
          {rows.length === 0 ? (
            <p className="py-2 text-sm text-muted-foreground">{OFFSET_COPY.noEntries}</p>
          ) : (
            <ul className="flex flex-col divide-y rounded-lg border text-sm">
              {rows.map((o) => {
                const open = expanded === o.id;
                return (
                  <li key={o.id} className="flex flex-col">
                    <button
                      type="button"
                      aria-expanded={open}
                      className="flex items-center gap-2 px-3 py-2 text-left"
                      onClick={() => setExpanded(open ? null : o.id)}
                    >
                      {open ? <ChevronDownIcon className="size-4" /> : <ChevronRightIcon className="size-4" />}
                      {/* スマホは「番号 名前 / 額」の 2 行 */}
                      <span className="flex flex-1 flex-col tabular-nums sm:flex-row sm:items-center">
                        <span className="whitespace-pre-wrap sm:flex-1">
                          {o.counterpartNumber}
                          {"  "}
                          {o.counterpartName}
                        </span>
                        <span className="text-right">
                          {OFFSET_COPY.offsetAmount} {formatYen(o.amount)}
                        </span>
                      </span>
                    </button>
                    {open && (
                      <div className="flex flex-col gap-2 border-t px-3 py-2 sm:pl-9">
                        <p className="font-semibold">{OFFSET_COPY.detailTitle}</p>
                        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 tabular-nums">
                          {offsetDetailLines(side, {
                            counterpartTargetBefore: o.counterpartTargetBefore,
                            amount: o.amount,
                            ownClearingAmount,
                          }).map((l) => (
                            <div key={l.label} className="contents">
                              <dt>{l.label}</dt>
                              <dd className="text-right">{l.value}</dd>
                            </div>
                          ))}
                          <dt>メモ</dt>
                          <dd className="text-right break-all">{o.memo ?? OFFSET_COPY.memoNone}</dd>
                        </dl>
                        <div className="flex items-center justify-between gap-2">
                          <Link
                            href={counterpartDetailHref(side, o.counterpartId)}
                            className="text-primary underline-offset-4 hover:underline"
                          >
                            {OFFSET_COPY.openCounterpart}
                          </Link>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={!canCancel || pending}
                            onClick={() => setConfirming(o.id)}
                          >
                            {OFFSET_COPY.cancelButton}
                          </Button>
                        </div>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}
      <ConfirmDialog
        open={confirming !== null}
        title={cancelOffsetCopy.title}
        fact={cancelOffsetCopy.fact}
        caption={cancelOffsetCopy.caption}
        prompt={cancelOffsetCopy.prompt}
        confirmLabel={OFFSET_COPY.cancelButton}
        cancelLabel={OFFSET_COPY.cancel}
        warning
        onConfirm={runCancel}
        onCancel={() => setConfirming(null)}
      />
    </section>
  );
}
