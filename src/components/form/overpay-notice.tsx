"use client";

// 責務: 過入金・過出金の知らせ（WinUI Overpay。設計 §6.6）。入金／出金の登録と、請求／支払・仕入・販売の保存の後に出す。3a は［閉じる］だけ
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { overpayCopy, type Overpay } from "@/core/overpay";

export function OverpayNotice({ overpay, onClose }: { overpay: Overpay | null; onClose: () => void }) {
  const copy = overpay && overpayCopy(overpay);
  return (
    <AlertDialog open={copy !== null} onOpenChange={(next) => !next && onClose()}>
      {copy && (
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{copy.title}</AlertDialogTitle>
            <AlertDialogDescription render={<div className="flex flex-col gap-2" />}>
              <span className="text-foreground">{copy.fact}</span>
              <span className="whitespace-pre-line text-foreground tabular-nums">{copy.detail}</span>
              <span>{copy.caption}</span>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{copy.closeLabel}</AlertDialogCancel>
          </AlertDialogFooter>
        </AlertDialogContent>
      )}
    </AlertDialog>
  );
}
