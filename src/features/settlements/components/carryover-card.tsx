// 責務: 請求／支払の詳細の繰越情報のカード（設計 §4.7・§6.1、WinUI Detail.xaml:442-464・Detail.xaml.cs:2372-2431）。追加のボタンは無い（取込は帯から）
import { CARRYOVER_COPY, carryoverCardText } from "../rules/carryover";
import type { Side } from "../rules/settlement-close";
import type { CarryoverCardRow } from "../server/carryovers";

export function CarryoverCard({
  side,
  rows,
  saved,
}: {
  side: Side;
  rows: readonly CarryoverCardRow[];
  /** false は新規（見出しだけ。WinUI Detail.xaml.cs:2375-2379） */
  saved: boolean;
}) {
  return (
    <section aria-label={CARRYOVER_COPY.cardTitle} className="flex flex-col gap-2 rounded-xl border bg-card p-4">
      <h3 className="font-semibold">{CARRYOVER_COPY.cardTitle}</h3>
      {!saved ? null : rows.length === 0 ? (
        <p className="py-2 text-sm text-muted-foreground">{CARRYOVER_COPY.cardEmpty}</p>
      ) : (
        <ul className="flex flex-col divide-y rounded-lg border text-sm">
          {rows.map((r) => {
            const t = carryoverCardText(side, r);
            return (
              <li key={r.id} className="flex flex-col px-3 py-2 whitespace-pre-wrap tabular-nums">
                <span>{t.head}</span>
                <span className="text-muted-foreground">{t.party}</span>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
