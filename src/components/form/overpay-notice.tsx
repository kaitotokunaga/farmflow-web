"use client";

// 責務: 過入金・過出金の知らせ（WinUI Overpay。設計 §6.6）。入金／出金の登録・修正・取消と、請求／支払・仕入・販売の保存の後に出す。
//       onOpenPartner があるときだけ［取引先を開く］を［閉じる］の左に出す（押したら呼び手が知らせを消して移る。閉じた後の移り先は走らせない）
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { overpayCopy, type Overpay } from "@/core/overpay";

export function OverpayNotice({
  overpay,
  onClose,
  onOpenPartner,
}: {
  overpay: Overpay | null;
  onClose: () => void;
  onOpenPartner?: () => void;
}) {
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
            {onOpenPartner && (
              <Button type="button" variant="outline" onClick={onOpenPartner}>
                {copy.openPartnerLabel}
              </Button>
            )}
            <AlertDialogCancel>{copy.closeLabel}</AlertDialogCancel>
          </AlertDialogFooter>
        </AlertDialogContent>
      )}
    </AlertDialog>
  );
}
