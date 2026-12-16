"use client";

// 責務: 相殺の選択のダイアログ（設計 §6.2・§4.2、WinUI Detail.xaml.cs:2893-3172）。選んだ順・合計・残枠は画面の見込みで、額はサーバーが実行のときに計算し直す
import { ChevronDownIcon, ChevronRightIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import type { z } from "zod";

import { BusyOverlay } from "@/components/form/busy-overlay";
import { Field } from "@/components/form/field";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { formatYen } from "@/core/decimal";
import { cn } from "@/lib/utils";
import type { ActionResult } from "@/platform/action-result";
import { NOT_FOUND_MESSAGE } from "@/platform/errors";

import {
  offsetDialogCopy,
  offsetErrorCopy,
  offsetHeaderText,
  offsetRowText,
  offsetSelectionTotals,
  type SelectOffsetsInput,
} from "../rules/offsets";
import type { Side } from "../rules/settlement-close";
import type { OffsetCardRow, SettlementFormData } from "../server/settlement-forms";
import { FULL_SCREEN_ON_MOBILE } from "./cash-entry-dialog";

export type SelectOffsets = (input: z.input<typeof SelectOffsetsInput>) => Promise<ActionResult<{ version: number }>>;
type OffsetDialogData = NonNullable<SettlementFormData["unit"]>["offsetDialog"];

export function OffsetSelectDialog({
  side,
  unitId,
  version,
  dialog,
  existing,
  select,
  onClose,
}: {
  side: Side;
  unitId: string;
  version: number;
  dialog: OffsetDialogData;
  existing: readonly OffsetCardRow[];
  select: SelectOffsets;
  onClose: () => void;
}) {
  const router = useRouter();
  const copy = offsetDialogCopy(side);
  const { candidates, ownRoom } = dialog;
  // 清算重量未確定の相手は選べない（結んでいてもチェックを外して出す）。自分の余地 0 なら全部（WinUI :3058）
  const enabled = (c: OffsetDialogData["candidates"][number]) => ownRoom > 0 && !c.amountUnconfirmed;
  // 開いたときの値（props が読み直されても変えない）: 選んだ順の初めは既に結んでいる相手（番号の降順）、seen は開いたときの相殺
  const [order, setOrder] = useState(() => candidates.filter((c) => c.linked && enabled(c)).map((c) => c.unitId));
  const [seenOffsetIds] = useState(() => existing.map((o) => o.id));
  const [memo, setMemo] = useState(() => existing[0]?.memo ?? "");
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const [pending, startTransition] = useTransition();

  const roomOf = new Map(candidates.map((c) => [c.unitId, c.room]));
  const totals = offsetSelectionTotals({
    ownRoom,
    picked: order.map((id) => ({ unitId: id, room: roomOf.get(id) ?? 0 })),
  });
  const empty = candidates.length === 0 ? copy.noCounterpart : ownRoom <= 0 ? copy.noOwnRoom : null;

  // チェックを外して付け直すと後ろに回る
  const toggle = (id: string) => setOrder((o) => (o.includes(id) ? o.filter((x) => x !== id) : [...o, id]));
  const toggleOpen = (id: string) =>
    setExpanded((s) => {
      const next = new Set(s);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  function submit() {
    startTransition(async () => {
      const r = await select({ unitId, side, version, picked: order, memo, seenOffsetIds });
      if (r.ok) return onClose();
      const e = offsetErrorCopy("select", r.error);
      toast.error(e.title, { description: e.description });
      // 衝突・相手が見つからないは古い候補のまま開いておかない（閉じて読み直す）
      if (r.error.code === "conflict" || r.error.message === NOT_FOUND_MESSAGE) {
        onClose();
        router.refresh();
      }
    });
  }

  return (
    <Dialog open onOpenChange={(next) => !next && !pending && onClose()}>
      <DialogContent className={cn(FULL_SCREEN_ON_MOBILE, "sm:max-w-2xl md:max-h-[85svh]")}>
        <BusyOverlay show={pending} label={copy.busy} />
        <DialogHeader>
          <DialogTitle>{copy.dialogTitle}</DialogTitle>
        </DialogHeader>
        {/* 相手が 0 件なら文言だけ（WinUI） */}
        {candidates.length > 0 && (
          <div className="flex flex-col gap-1 tabular-nums">
            <p>{offsetHeaderText(dialog.clearingAmount, ownRoom)}</p>
            <p>{copy.total(totals.total)}</p>
            <p>{copy.remaining(totals.remaining)}</p>
          </div>
        )}
        <div className="-mx-4 flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-4">
          {empty && <p className="text-muted-foreground">{empty}</p>}
          {candidates.map((c) => {
            const open = expanded.has(c.unitId);
            const can = enabled(c);
            return (
              <div key={c.unitId} className={cn("flex flex-col gap-2 rounded-lg border p-3", !can && "opacity-60")}>
                <div className="flex items-center gap-3">
                  <Checkbox
                    id={`offset-${c.unitId}`}
                    checked={order.includes(c.unitId)}
                    disabled={!can}
                    onCheckedChange={() => toggle(c.unitId)}
                  />
                  <label htmlFor={`offset-${c.unitId}`} className="flex flex-1 flex-col tabular-nums">
                    <span className="whitespace-pre-wrap">{offsetRowText(c)}</span>
                    {c.amountUnconfirmed && (
                      <span className="text-sm text-muted-foreground">
                        {c.linked ? copy.weightUnconfirmedLinked : copy.weightUnconfirmed}
                      </span>
                    )}
                  </label>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-expanded={open}
                    aria-label={`${c.unitNumber} の内訳を${open ? "閉じる" : "開く"}`}
                    onClick={() => toggleOpen(c.unitId)}
                  >
                    {open ? <ChevronDownIcon /> : <ChevronRightIcon />}
                  </Button>
                </div>
                {open && (
                  <div className="flex flex-col gap-1 pl-7 text-sm tabular-nums">
                    {c.documents.map((d, i) => (
                      <p key={i} className="text-muted-foreground">
                        {d}
                      </p>
                    ))}
                    <dl className="grid grid-cols-[auto_1fr] gap-x-4">
                      <dt>合計</dt>
                      <dd className="text-right">{formatYen(c.clearingAmount)}</dd>
                      <dt>{copy.offsetAmount}</dt>
                      <dd className="text-right">{formatYen(c.offsetAmount)}</dd>
                      <dt>対象額</dt>
                      <dd className="text-right">{formatYen(c.targetAmount)}</dd>
                    </dl>
                  </div>
                )}
              </div>
            );
          })}
        </div>
        <Field id="offset-memo" label={copy.memoLabel}>
          <Input id="offset-memo" value={memo} onChange={(e) => setMemo(e.target.value)} />
        </Field>
        <DialogFooter>
          <Button type="button" variant="outline" disabled={pending} onClick={onClose}>
            {copy.cancel}
          </Button>
          <Button type="button" disabled={pending || empty !== null} onClick={submit}>
            {existing.length === 0 ? copy.register : copy.update}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
