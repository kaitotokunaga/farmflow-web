"use client";

// 責務: 入金／出金の登録のダイアログ（設計 §6.2、WinUI Detail.xaml.cs:2535-2614）。詳細と一覧が使う。クローズ扱い・未確定の支払は開く側が先に止める
import { useState, useTransition } from "react";
import { toast } from "sonner";
import type { z } from "zod";

import { BusyOverlay } from "@/components/form/busy-overlay";
import { Field } from "@/components/form/field";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { todayJst } from "@/core/date-only";
import { numberFromField } from "@/core/number-field";
import type { Overpay } from "@/core/overpay";
import type { ActionResult } from "@/platform/action-result";

import {
  CASH_BUSY,
  cashAmountText,
  cashErrorCopy,
  defaultCashAmount,
  PostCashInput,
  registerCashCopy,
} from "../rules/cash";
import type { Side } from "../rules/settlement-close";

export type PostCash = (input: z.input<typeof PostCashInput>) => Promise<ActionResult<{ overpay: Overpay | null }>>;

/** スマホ（768px 未満）は画面いっぱい、ボタンは下に固定（対象取引の選択と同じ） */
export const FULL_SCREEN_ON_MOBILE =
  "flex flex-col max-md:top-0 max-md:left-0 max-md:h-svh max-md:max-w-none max-md:translate-x-0 max-md:translate-y-0 max-md:rounded-none";

export function CashEntryDialog({
  side,
  unit,
  postCash,
  onDone,
  onClose,
}: {
  side: Side;
  unit: { id: string; unitNumber: string; difference: number; targetAmount: number };
  postCash: PostCash;
  onDone: (overpay: Overpay | null) => void;
  onClose: () => void;
}) {
  const copy = registerCashCopy(side);
  const [entryDate, setEntryDate] = useState(() => todayJst(new Date()));
  const [amount, setAmount] = useState(() => String(defaultCashAmount(unit)));
  const [pending, startTransition] = useTransition();

  function register() {
    const input = { unitId: unit.id, side, amount: numberFromField(amount), entryDate };
    const parsed = PostCashInput.safeParse(input);
    if (!parsed.success) {
      const e = cashErrorCopy(side, { code: "invalid_input", message: parsed.error.issues[0].message });
      toast.error(e.title, { description: e.description });
      return;
    }
    startTransition(async () => {
      const r = await postCash(input);
      if (r.ok) onDone(r.data.overpay);
      else {
        const e = cashErrorCopy(side, r.error);
        toast.error(e.title, { description: e.description });
      }
    });
  }

  return (
    <Dialog open onOpenChange={(next) => !next && !pending && onClose()}>
      <DialogContent className={FULL_SCREEN_ON_MOBILE}>
        <BusyOverlay show={pending} label={CASH_BUSY.post} />
        <DialogHeader>
          <DialogTitle>{copy.title}</DialogTitle>
        </DialogHeader>
        <div className="flex flex-1 flex-col gap-4">
          <p>{copy.fact}</p>
          <Field id="cash-entry-date" label={copy.dateLabel}>
            <Input id="cash-entry-date" type="date" value={entryDate} onChange={(e) => setEntryDate(e.target.value)} />
          </Field>
          <Field id="cash-amount" label={copy.amountLabel}>
            <Input
              id="cash-amount"
              inputMode="numeric"
              className="text-right tabular-nums"
              value={amount}
              onChange={(e) => setAmount(cashAmountText(e.target.value))}
            />
          </Field>
          <p className="text-muted-foreground">{copy.caption}</p>
          <p>{copy.prompt}</p>
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" disabled={pending} onClick={onClose}>
            {copy.cancelLabel}
          </Button>
          <Button type="button" disabled={pending} onClick={register}>
            {copy.confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
