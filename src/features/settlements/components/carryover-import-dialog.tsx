"use client";

// 責務: 繰越の取込のダイアログ（設計 §6.3・§4.6、WinUI Detail.xaml.cs:2712-2830）。既定で全部チェック。額はサーバーが実行のときに計算し直す（全部か無し。仮決定 8）
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import type { z } from "zod";

import { BusyOverlay } from "@/components/form/busy-overlay";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import type { ActionResult } from "@/platform/action-result";

import {
  CARRYOVER_COPY,
  carryoverDoneText,
  carryoverErrorCopy,
  carryoverRowText,
  type ImportCarryoversInput,
} from "../rules/carryover";
import type { Side } from "../rules/settlement-close";
import type { CarryoverCandidate } from "../server/carryovers";
import { FULL_SCREEN_ON_MOBILE } from "./cash-entry-dialog";

export type ImportCarryovers = (
  input: z.input<typeof ImportCarryoversInput>,
) => Promise<ActionResult<{ version: number }>>;

export function CarryoverImportDialog({
  side,
  unitId,
  version,
  candidates,
  importCarryovers,
  onClose,
}: {
  side: Side;
  unitId: string;
  version: number;
  candidates: readonly CarryoverCandidate[];
  importCarryovers: ImportCarryovers;
  onClose: () => void;
}) {
  const router = useRouter();
  const [picked, setPicked] = useState<ReadonlySet<string>>(() => new Set(candidates.map((c) => c.unitId)));
  const [pending, startTransition] = useTransition();

  const toggle = (id: string) =>
    setPicked((s) => {
      const next = new Set(s);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  function submit() {
    // 並びは画面の順（サーバーが発行日 → 番号に並べ直す）
    const fromUnitIds = candidates.filter((c) => picked.has(c.unitId)).map((c) => c.unitId);
    if (fromUnitIds.length === 0) {
      toast.error(CARRYOVER_COPY.noneTitle, { description: CARRYOVER_COPY.noneMessage });
      return;
    }
    startTransition(async () => {
      const r = await importCarryovers({ unitId, side, version, fromUnitIds });
      if (r.ok) {
        toast.success(CARRYOVER_COPY.doneTitle, { description: carryoverDoneText(fromUnitIds.length) });
        return onClose();
      }
      const e = carryoverErrorCopy(r.error);
      toast.error(e.title, { description: e.description });
      // 古い候補のまま開いておかない（refreshOnOk は失敗では読み直さない）
      onClose();
      router.refresh();
    });
  }

  return (
    <Dialog open onOpenChange={(next) => !next && !pending && onClose()}>
      <DialogContent className={cn(FULL_SCREEN_ON_MOBILE, "sm:max-w-xl md:max-h-[85svh]")}>
        <BusyOverlay show={pending} label={CARRYOVER_COPY.busy} />
        <DialogHeader>
          <DialogTitle>{CARRYOVER_COPY.dialogTitle}</DialogTitle>
        </DialogHeader>
        <div className="-mx-4 flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-4">
          {candidates.map((c) => (
            <div key={c.unitId} className="flex items-center gap-3 rounded-lg border p-3">
              <Checkbox
                id={`carryover-${c.unitId}`}
                checked={picked.has(c.unitId)}
                onCheckedChange={() => toggle(c.unitId)}
              />
              <label htmlFor={`carryover-${c.unitId}`} className="flex-1 whitespace-pre-wrap tabular-nums">
                {carryoverRowText(side, c)}
              </label>
            </div>
          ))}
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" disabled={pending} onClick={onClose}>
            {CARRYOVER_COPY.cancelLabel}
          </Button>
          <Button type="button" disabled={pending} onClick={submit}>
            {CARRYOVER_COPY.confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
