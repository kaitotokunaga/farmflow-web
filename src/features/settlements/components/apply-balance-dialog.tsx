"use client";

// 責務: 未充当の充当のダイアログ（設計 §6.2、WinUI Detail.xaml.cs:2639-2697）。額は未充当と差額から決まり、入力させない（充当日だけ）
import { useState, useTransition } from "react";
import { toast } from "sonner";
import type { z } from "zod";

import { BusyOverlay } from "@/components/form/busy-overlay";
import { Field } from "@/components/form/field";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { todayJst } from "@/core/date-only";
import type { ActionResult } from "@/platform/action-result";

import {
  ApplyPartnerBalanceInput,
  applyBalanceCopy,
  balanceApplyAmount,
  CASH_BUSY,
  cashErrorCopy,
} from "../rules/cash";
import type { Side } from "../rules/settlement-close";
import { FULL_SCREEN_ON_MOBILE } from "./cash-entry-dialog";

export type ApplyBalance = (input: z.input<typeof ApplyPartnerBalanceInput>) => Promise<ActionResult<void>>;

export function ApplyBalanceDialog({
  side,
  unit,
  balance,
  applyBalance,
  onDone,
  onClose,
}: {
  side: Side;
  unit: { id: string; unitNumber: string; difference: number };
  balance: number;
  applyBalance: ApplyBalance;
  onDone: () => void;
  onClose: () => void;
}) {
  const amount = balanceApplyAmount(balance, unit.difference);
  const copy = applyBalanceCopy(side, { unitNumber: unit.unitNumber, balance, room: unit.difference, amount });
  const [allocationDate, setAllocationDate] = useState(() => todayJst(new Date()));
  const [pending, startTransition] = useTransition();

  function apply() {
    const input = { unitId: unit.id, side, amount, allocationDate };
    const parsed = ApplyPartnerBalanceInput.safeParse(input);
    if (!parsed.success) {
      const e = cashErrorCopy(side, { code: "invalid_input", message: parsed.error.issues[0].message });
      toast.error(e.title, { description: e.description });
      return;
    }
    startTransition(async () => {
      const r = await applyBalance(input);
      if (r.ok) onDone();
      else {
        const e = cashErrorCopy(side, r.error);
        toast.error(e.title, { description: e.description });
      }
    });
  }

  return (
    <Dialog open onOpenChange={(next) => !next && !pending && onClose()}>
      <DialogContent className={FULL_SCREEN_ON_MOBILE}>
        <BusyOverlay show={pending} label={CASH_BUSY.apply} />
        <DialogHeader>
          <DialogTitle>{copy.title}</DialogTitle>
        </DialogHeader>
        <div className="flex flex-1 flex-col gap-4">
          <p>{copy.fact}</p>
          <p className="whitespace-pre-line tabular-nums">{copy.detail}</p>
          <Field id="allocation-date" label={copy.dateLabel}>
            <Input
              id="allocation-date"
              type="date"
              value={allocationDate}
              onChange={(e) => setAllocationDate(e.target.value)}
            />
          </Field>
          <p className="text-muted-foreground">{copy.caption}</p>
          <p>{copy.prompt}</p>
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" disabled={pending} onClick={onClose}>
            {copy.cancelLabel}
          </Button>
          <Button type="button" disabled={pending} onClick={apply}>
            {copy.confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
