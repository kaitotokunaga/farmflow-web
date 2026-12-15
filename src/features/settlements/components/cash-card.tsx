// 責務: 請求／支払の詳細の入金情報・出金情報のカード（設計 §6.1・§4.9、WinUI Detail.xaml:471-485）。追加・取消のボタンは置かない
import { Button } from "@/components/ui/button";
import { Decimal, formatN0 } from "@/core/decimal";
import { cn } from "@/lib/utils";

import { cashCardCopy, cashEntryRowText } from "../rules/cash";
import type { Side } from "../rules/settlement-close";
import type { SettlementFormData } from "../server/settlement-forms";

type Unit = NonNullable<SettlementFormData["unit"]>;

export function CashCard({
  side,
  unit,
  canApply,
  onApply,
}: {
  side: Side;
  /** null は新規 */
  unit: Pick<Unit, "partnerBalance" | "cashEntries"> | null;
  canApply: boolean;
  onApply: () => void;
}) {
  const copy = cashCardCopy(side);
  return (
    <section aria-label={copy.title} className="flex flex-col gap-2 rounded-xl border bg-card p-4">
      <h3 className="font-semibold">{copy.title}</h3>
      {unit === null ? (
        <p className="py-2 text-sm text-muted-foreground">{copy.newUnit}</p>
      ) : (
        <>
          <div className="flex items-center gap-4 text-sm">
            <span>{copy.balanceLabel}</span>
            <span className="tabular-nums">{formatN0(Decimal.fromInt(unit.partnerBalance))} 円</span>
            {canApply && (
              <Button type="button" variant="outline" size="sm" onClick={onApply}>
                {copy.applyLabel}
              </Button>
            )}
          </div>
          {unit.cashEntries.length === 0 ? (
            <p className="py-2 text-sm text-muted-foreground">{copy.empty}</p>
          ) : (
            <ul className="flex flex-col divide-y rounded-lg border text-sm">
              {unit.cashEntries.map((e) => {
                const t = cashEntryRowText(e);
                return (
                  <li
                    key={e.id}
                    className={cn(
                      "grid grid-cols-[auto_1fr] gap-x-4 px-3 py-2 sm:grid-cols-[7rem_10rem_1fr]",
                      e.cancelled && "text-muted-foreground",
                    )}
                  >
                    <span className="tabular-nums">{t.dateText}</span>
                    <span className="text-right tabular-nums sm:text-left">{t.amountText}</span>
                    {/* スマホはメモを 2 行目に */}
                    <span className="col-span-2 break-all sm:col-span-1">{e.memo}</span>
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}
    </section>
  );
}
