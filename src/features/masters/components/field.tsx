// 責務: 入力欄の見出しと、その欄の誤り（WinUI 版の Header 付きの欄）
import type { ReactNode } from "react";

import { Label } from "@/components/ui/label";

export function Field({
  id,
  label,
  errors,
  children,
}: {
  id: string;
  label: string;
  errors?: string[];
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor={id}>{label}</Label>
      {children}
      {errors?.map((m) => (
        <p key={m} className="text-sm text-destructive">
          {m}
        </p>
      ))}
    </div>
  );
}
