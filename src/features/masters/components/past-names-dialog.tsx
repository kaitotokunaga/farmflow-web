"use client";

// 責務: 子の名前が変わったときの「過去の取引の名前も更新するか」の確認（3 択。仕様 Q-061）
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

export function PastNamesDialog({
  open,
  onChoose,
  onCancel,
}: {
  open: boolean;
  onChoose: (updatePastNames: boolean) => void;
  onCancel: () => void;
}) {
  return (
    <AlertDialog open={open} onOpenChange={(next) => !next && onCancel()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>過去の取引の名前</AlertDialogTitle>
          <AlertDialogDescription render={<div className="flex flex-col gap-2" />}>
            <span className="text-foreground">
              加算区分・付帯数量区分の名前が変わりました。過去の取引に記録された名前も更新しますか？
            </span>
            <span>金額・数量は変わりません。</span>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>キャンセル</AlertDialogCancel>
          <Button type="button" variant="outline" onClick={() => onChoose(false)}>
            今後だけ
          </Button>
          <Button type="button" onClick={() => onChoose(true)}>
            過去も更新する
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
