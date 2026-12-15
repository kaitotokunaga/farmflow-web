"use client";

// 責務: 確認のダイアログ。WinUI 版の確認と同じ 3 段（事実・補足・問いかけ）。警告は赤系。取り返しのつかない操作（削除・取消）だけ、開いて約 3 秒は確定を押せない（ADR 015）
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

/** 取り返しのつかない操作の誤操作防止の待ち（WinUI 版 non-functional.md「警告ダイアログ」。ADR 015 で削除・取消だけに） */
const IRREVERSIBLE_DELAY_MS = 3000;

type Props = {
  open: boolean;
  title: string;
  fact: string;
  caption?: string;
  prompt?: string;
  confirmLabel: string;
  cancelLabel: string;
  /** 在庫不足・作業中・利用停止などの警告（赤系） */
  warning?: boolean;
  /** 削除・取消など取り返しのつかない操作。警告の赤系に加え、開いて約 3 秒は確定を押せない */
  irreversible?: boolean;
  /** 確定を押せなくする（選ぶまで待つ問いなど）。hidden はボタンごと消す */
  confirm?: "enabled" | "disabled" | "hidden";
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
  irreversible = false,
  confirm = "enabled",
  children,
  onConfirm,
}: Omit<Props, "open" | "onCancel">) {
  const [ready, setReady] = useState(!irreversible);
  const danger = warning || irreversible;
  useEffect(() => {
    if (ready) return;
    const timer = setTimeout(() => setReady(true), IRREVERSIBLE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [ready]);

  return (
    <AlertDialogContent>
      <AlertDialogHeader>
        <AlertDialogTitle className={cn(danger && "text-destructive")}>{title}</AlertDialogTitle>
        <AlertDialogDescription render={<div className="flex flex-col gap-2" />}>
          <span className="text-foreground">{fact}</span>
          {caption && <span>{caption}</span>}
          {prompt && <span className="text-foreground">{prompt}</span>}
        </AlertDialogDescription>
      </AlertDialogHeader>
      {children}
      <AlertDialogFooter>
        <AlertDialogCancel>{cancelLabel}</AlertDialogCancel>
        {confirm !== "hidden" && (
          <Button
            type="button"
            className={danger ? DANGER_BUTTON : undefined}
            disabled={!ready || confirm === "disabled"}
            onClick={onConfirm}
          >
            {confirmLabel}
          </Button>
        )}
      </AlertDialogFooter>
    </AlertDialogContent>
  );
}
