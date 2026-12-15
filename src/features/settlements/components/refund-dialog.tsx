"use client";

// 責務: 未充当の返金／返還のダイアログ（設計 §6.5、WinUI PAD.xaml.cs:594-660）。取引先詳細の［返金］／［返還］（?refund=）で開く。
//       メモは欄を出さずサーバーの既定（F-061 の 17）。成功の知らせは出さない。閉じる・成功で closeHref へ移る
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import type { z } from "zod";

import { BusyOverlay } from "@/components/form/busy-overlay";
import { Field } from "@/components/form/field";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import type { ActionResult } from "@/platform/action-result";

import { cashAmountFromField, cashErrorCopy, refundBusy, refundCopy, RefundPartnerBalanceInput } from "../rules/cash";
import type { Side } from "../rules/settlement-close";
import { FULL_SCREEN_ON_MOBILE } from "./cash-entry-dialog";

export type RefundBalance = (input: z.input<typeof RefundPartnerBalanceInput>) => Promise<ActionResult<void>>;

export function RefundDialog({
  partnerId,
  partnerName,
  side,
  balance,
  refund,
  closeHref,
  today,
}: {
  partnerId: string;
  partnerName: string;
  side: Side;
  balance: number;
  refund: RefundBalance;
  closeHref: string;
  today: string;
}) {
  const router = useRouter();
  const copy = refundCopy(side, { partnerName, balance });
  const [open, setOpen] = useState(true);
  const [refundDate, setRefundDate] = useState(today);
  const [amount, setAmount] = useState(String(balance));
  const [pending, startTransition] = useTransition();

  const close = () => {
    setOpen(false);
    router.replace(closeHref, { scroll: false });
  };
  const fail = (e: { code: string; message: string }) => {
    const c = cashErrorCopy(side, e);
    toast.error(c.title, { description: c.description });
  };

  function submit() {
    const input = { partnerId, side, amount: cashAmountFromField(amount), refundDate };
    const parsed = RefundPartnerBalanceInput.safeParse(input);
    if (!parsed.success) return fail({ code: "invalid_input", message: parsed.error.issues[0].message });
    startTransition(async () => {
      const r = await refund(input);
      if (r.ok) close();
      else fail(r.error);
    });
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !next && !pending && close()}>
      <DialogContent className={FULL_SCREEN_ON_MOBILE}>
        <BusyOverlay show={pending} label={refundBusy(side)} />
        <DialogHeader>
          <DialogTitle>{copy.title}</DialogTitle>
        </DialogHeader>
        <div className="flex flex-1 flex-col gap-4">
          <p>{copy.fact}</p>
          <p className="whitespace-pre-line tabular-nums">{copy.detail}</p>
          <p className="text-muted-foreground">{copy.caption}</p>
          <Field id="refund-date" label={copy.dateLabel}>
            <Input id="refund-date" type="date" value={refundDate} onChange={(e) => setRefundDate(e.target.value)} />
          </Field>
          <Field id="refund-amount" label={copy.amountLabel}>
            <Input
              id="refund-amount"
              inputMode="decimal"
              className="text-right tabular-nums"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
            />
          </Field>
          <p>{copy.prompt}</p>
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" disabled={pending} onClick={close}>
            {copy.cancelLabel}
          </Button>
          <Button type="button" disabled={pending} onClick={submit}>
            {copy.confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
