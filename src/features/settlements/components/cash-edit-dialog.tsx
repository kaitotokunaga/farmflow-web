"use client";

// 責務: 取引先詳細の入出金の行のダイアログ（設計 §6.5、WinUI PAD.xaml.cs:304-585）。取り消していない行は修正・関連の返金の問い・取消の確認、
//       取り消した行は内容だけ。閉じる・成功で closeHref（?entry= なし）へ移る。衝突・取消済の誤りも閉じて読み直す。成功の後に読み直した detail で開き直さないよう、閉じた状態を持つ
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import type { z } from "zod";

import { BusyOverlay } from "@/components/form/busy-overlay";
import { ConfirmDialog } from "@/components/form/confirm-dialog";
import { DANGER_BUTTON } from "@/components/form/danger";
import { Field } from "@/components/form/field";
import { OverpayNotice } from "@/components/form/overpay-notice";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import type { Overpay } from "@/core/overpay";
import type { ActionResult } from "@/platform/action-result";

import {
  asksAboutRefunds,
  CancelCashEntryInput,
  cancelConfirmCopy,
  CASH_BUSY,
  CASH_MESSAGES,
  cashAmountFromField,
  cashEditCopy,
  cashEntryBreakdownLines,
  cashEntryBreakdownRows,
  cashEntrySeen,
  cashErrorCopy,
  cashSummaryTitle,
  relatedRefundCopy,
  ReplaceCashEntryInput,
} from "../rules/cash";
import type { CashEntryDetail } from "../server/settlement-forms";
import { FULL_SCREEN_ON_MOBILE } from "./cash-entry-dialog";

export type ReplaceCash = (
  input: z.input<typeof ReplaceCashEntryInput>,
) => Promise<ActionResult<{ id: string; overpay: Overpay | null }>>;
export type CancelCash = (
  input: z.input<typeof CancelCashEntryInput>,
) => Promise<ActionResult<{ overpay: Overpay | null }>>;

/** edit = 修正のダイアログ、ask-* = 関連の返金の問い、confirm-cancel = 取消の確認、done = 閉じた（知らせだけ） */
type Step = "edit" | "ask-replace" | "ask-cancel" | "confirm-cancel" | "done";

export function CashEditDialog({
  detail,
  replace,
  cancel,
  closeHref,
}: {
  detail: CashEntryDetail;
  replace: ReplaceCash;
  cancel: CancelCash;
  closeHref: string;
}) {
  const router = useRouter();
  const { side } = detail;
  const [step, setStep] = useState<Step>("edit");
  const [overpay, setOverpay] = useState<Overpay | null>(null);
  const [answer, setAnswer] = useState<"yes" | "no" | null>(null);
  const [running, setRunning] = useState<"replace" | "cancel">("replace");
  const [entryDate, setEntryDate] = useState<string>(detail.entryDate);
  const [amount, setAmount] = useState(String(detail.amount));
  const [memo, setMemo] = useState(detail.memo ?? "");
  const [pending, startTransition] = useTransition();
  // 開いた時点に見た充当先と関連の返金。server はこれに無いものが増えていたら衝突で止める
  const [seen] = useState(() => cashEntrySeen(detail));

  const close = () => {
    setStep("done");
    router.replace(closeHref, { scroll: false });
  };
  const fail = (e: { code: string; message: string }) => {
    const c = cashErrorCopy(side, e);
    toast.error(c.title, { description: c.description });
  };
  const breakdown = cashEntryBreakdownLines(side, cashEntryBreakdownRows(detail, detail.claims, detail.refunds)).join(
    "\n",
  );
  const replaceInput = (cancelRefundIds: string[]) => ({
    entryId: detail.id,
    side,
    amount: cashAmountFromField(amount),
    entryDate,
    memo,
    cancelRefundIds,
    ...seen,
  });

  /** 問い・確認は閉じて修正のダイアログの上で待つ（二度押しさせない） */
  function run(kind: "replace" | "cancel", cancelRefundIds: string[]) {
    setRunning(kind);
    setStep("edit");
    startTransition(async () => {
      const r =
        kind === "replace"
          ? await replace(replaceInput(cancelRefundIds))
          : await cancel({ entryId: detail.id, cancelRefundIds, ...seen });
      if (!r.ok) {
        fail(r.error);
        // 衝突・取消済は古い内訳のまま開いておかない（閉じて読み直す）。不足・日付などは直して押し直せるよう残す
        if (r.error.code === "conflict" || r.error.message === CASH_MESSAGES.alreadyCancelled) close();
      } else if (r.data.overpay) {
        setStep("done");
        setOverpay(r.data.overpay);
      } else close();
    });
  }
  const ask = (next: Step) => {
    setAnswer(null);
    setStep(next);
  };

  function submitReplace() {
    const parsed = ReplaceCashEntryInput.safeParse(replaceInput([]));
    if (!parsed.success) return fail({ code: "invalid_input", message: parsed.error.issues[0].message });
    const relatedCount = detail.related.length;
    if (asksAboutRefunds({ amount: detail.amount, newAmount: parsed.data.amount, relatedCount })) ask("ask-replace");
    else run("replace", []);
  }
  function startCancel() {
    const relatedCount = detail.related.length;
    ask(asksAboutRefunds({ amount: detail.amount, newAmount: null, relatedCount }) ? "ask-cancel" : "confirm-cancel");
  }

  const notice = (
    <OverpayNotice
      overpay={overpay}
      onClose={() => {
        setOverpay(null);
        close();
      }}
    />
  );

  if (detail.cancelled || step === "done")
    return (
      <>
        <Dialog open={step !== "done"} onOpenChange={(next) => !next && close()}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>{cashSummaryTitle(side, detail.amount)}</DialogTitle>
            </DialogHeader>
            <p className="whitespace-pre-wrap tabular-nums">{breakdown}</p>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={close}>
                {cashEditCopy(side).closeLabel}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
        {notice}
      </>
    );

  const copy = cashEditCopy(side);
  const forCancel = step === "ask-cancel";
  const q = relatedRefundCopy(side, {
    forCancel,
    originalAmount: detail.amount,
    newAmount: cashAmountFromField(amount),
    refundTotal: detail.related.reduce((a, r) => a + Math.abs(r.amount), 0),
    count: detail.related.length,
  });
  const confirmCancel = cancelConfirmCopy(side, detail.amount);
  const back = () => !pending && setStep("edit");

  return (
    <>
      <Dialog open={step === "edit"} onOpenChange={(next) => !next && !pending && close()}>
        <DialogContent className={FULL_SCREEN_ON_MOBILE}>
          <BusyOverlay show={pending} label={CASH_BUSY[running]} />
          <DialogHeader>
            <DialogTitle>{copy.title}</DialogTitle>
          </DialogHeader>
          <div className="flex flex-1 flex-col gap-4 overflow-y-auto">
            <p>{copy.fact}</p>
            <p className="whitespace-pre-wrap tabular-nums">{breakdown}</p>
            <p className="text-muted-foreground">{copy.caption}</p>
            <Field id="cash-edit-date" label={copy.dateLabel}>
              <Input id="cash-edit-date" type="date" value={entryDate} onChange={(e) => setEntryDate(e.target.value)} />
            </Field>
            <Field id="cash-edit-amount" label={copy.amountLabel}>
              <Input
                id="cash-edit-amount"
                inputMode="decimal"
                className="text-right tabular-nums"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
              />
            </Field>
            <Field id="cash-edit-memo" label={copy.memoLabel}>
              <Input id="cash-edit-memo" value={memo} onChange={(e) => setMemo(e.target.value)} />
            </Field>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" disabled={pending} onClick={close}>
              {copy.cancelLabel}
            </Button>
            <Button type="button" className={DANGER_BUTTON} disabled={pending} onClick={startCancel}>
              {copy.cancelEntryLabel}
            </Button>
            <Button type="button" disabled={pending} onClick={submitReplace}>
              {copy.confirmLabel}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <ConfirmDialog
        open={step === "ask-replace" || step === "ask-cancel"}
        title={q.title}
        fact={q.fact}
        caption={q.detail}
        confirmLabel={q.confirmLabel}
        cancelLabel={q.cancelLabel}
        // 待ちと赤は取消だけ。修正は「いいえ」ですぐ押せる（WinUI PAD.xaml.cs:518-551 は待ちなし。A5 の待ちは取消に足したもの）
        irreversible={forCancel}
        confirm={answer === "no" ? "enabled" : answer === "yes" ? "hidden" : "disabled"}
        onConfirm={() =>
          run(
            forCancel ? "cancel" : "replace",
            detail.related.map((r) => r.id),
          )
        }
        onCancel={back}
      >
        <fieldset className="flex flex-col gap-2 text-sm">
          <legend className="mb-2 font-semibold">{q.heading}</legend>
          <p>{q.question}</p>
          {(["yes", "no"] as const).map((v) => (
            <label key={v} className="flex items-start gap-2 rounded-lg border p-3">
              <input
                type="radio"
                name="refund-fact"
                className="mt-1"
                checked={answer === v}
                onChange={() => setAnswer(v)}
              />
              <span className="flex flex-col gap-1">
                <span>{v === "yes" ? q.yesLabel : q.noLabel}</span>
                <span className="text-xs text-muted-foreground">{v === "yes" ? q.yesCaption : q.noCaption}</span>
              </span>
            </label>
          ))}
          <p className="font-semibold">{answer === "yes" ? q.yesCaption : answer === "no" ? q.noPicked : q.noChoice}</p>
        </fieldset>
      </ConfirmDialog>
      <ConfirmDialog
        open={step === "confirm-cancel"}
        title={confirmCancel.title}
        fact={confirmCancel.fact}
        confirmLabel={confirmCancel.confirmLabel}
        cancelLabel={confirmCancel.cancelLabel}
        irreversible
        onConfirm={() => run("cancel", [])}
        onCancel={back}
      />
      {notice}
    </>
  );
}
