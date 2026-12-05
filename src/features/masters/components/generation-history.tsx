// 責務: 世代の「適用中」カードと「適用履歴」（消費税率・端数処理。WinUI 版の歴代の一覧）
import type { ReactNode } from "react";

import { Badge } from "@/components/ui/badge";

import { GENERATION_STATUS_LABEL, type GenerationStatus } from "../rules/generations";

export type GenerationRow = { id: string; label: string; effectiveFrom: string; status: GenerationStatus };

export function GenerationHistory<R extends GenerationRow>({
  applied,
  rows,
  addButton,
  actions,
}: {
  applied: string;
  rows: R[];
  addButton?: ReactNode;
  actions: (row: R) => ReactNode;
}) {
  return (
    <div className="flex flex-col gap-4">
      <div className="rounded-lg border bg-muted/40 p-3">
        <p className="text-xs text-muted-foreground">適用中</p>
        <p className="text-sm font-medium">{applied}</p>
      </div>
      <div className="flex items-center gap-2">
        <h3 className="flex-1 text-sm font-semibold">適用履歴</h3>
        {addButton}
      </div>
      <ul className="flex flex-col overflow-hidden rounded-lg border">
        {rows.map((row) => (
          <li key={row.id} className="flex items-center gap-2 border-b px-3 py-2 last:border-b-0">
            <div className="min-w-0 flex-1">
              <p className="text-sm">{row.label}</p>
              <p className="text-xs text-muted-foreground">適用開始 {row.effectiveFrom}</p>
            </div>
            <Badge variant={row.status === "current" ? "default" : "outline"}>
              {GENERATION_STATUS_LABEL[row.status]}
            </Badge>
            {actions(row)}
          </li>
        ))}
      </ul>
    </div>
  );
}
