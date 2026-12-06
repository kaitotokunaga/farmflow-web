"use client";

// 責務: 確認のダイアログ。WinUI 版の確認と同じ 3 段（事実・補足・問いかけ）。警告は赤系で、開いて約 3 秒は確定を押せない
import { useEffect, useState, type ReactNode } from "react";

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
import { cn } from "@/lib/utils";

import { DANGER_BUTTON } from "./danger";

/** 警告ダイアログの誤操作防止の待ち（WinUI 版 non-functional.md「警告ダイアログ」） */
const WARNING_DELAY_MS = 3000;

type Props = {
  open: boolean;
  title: string;
  fact: string;
  caption?: string;
  prompt?: string;
  confirmLabel: string;
  cancelLabel: string;
  /** 在庫不足・作業中・利用停止・削除などの警告 */
  warning?: boolean;
  /** 打って確かめる欄など（取り消しの確認） */
  children?: ReactNode;
  onConfirm: () => void;
  onCancel: () => void;
};

export function ConfirmDialog({ open, onCancel, ...props }: Props) {
  return (
    <AlertDialog open={open} onOpenChange={(next) => !next && onCancel()}>
      {/* 開くたびに作り直し、待ちを数え直す */}
      {open && <Content {...props} />}
    </AlertDialog>
  );
}

function Content({
  title,
  fact,
  caption,
  prompt,
  confirmLabel,
  cancelLabel,
  warning = false,
  children,
  onConfirm,
}: Omit<Props, "open" | "onCancel">) {
  const [ready, setReady] = useState(!warning);
  useEffect(() => {
    if (ready) return;
    const timer = setTimeout(() => setReady(true), WARNING_DELAY_MS);
    return () => clearTimeout(timer);
  }, [ready]);

  return (
    <AlertDialogContent>
      <AlertDialogHeader>
        <AlertDialogTitle className={cn(warning && "text-destructive")}>{title}</AlertDialogTitle>
        <AlertDialogDescription render={<div className="flex flex-col gap-2" />}>
          <span className="text-foreground">{fact}</span>
          {caption && <span>{caption}</span>}
          {prompt && <span className="text-foreground">{prompt}</span>}
        </AlertDialogDescription>
      </AlertDialogHeader>
      {children}
      <AlertDialogFooter>
        <AlertDialogCancel>{cancelLabel}</AlertDialogCancel>
        <Button type="button" className={warning ? DANGER_BUTTON : undefined} disabled={!ready} onClick={onConfirm}>
          {confirmLabel}
        </Button>
      </AlertDialogFooter>
    </AlertDialogContent>
  );
}
