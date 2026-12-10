// 責務: 販売明細の在庫見込み（現在庫と販売数量から、足りるか・残り・不足）と表示
import { Decimal } from "@/core/decimal";

export type StockForecast = { ok: boolean; current: Decimal; after: Decimal };

export function stockForecast(current: Decimal, decrease: Decimal): StockForecast {
  const after = current.sub(decrease);
  return { ok: after.sign() >= 0, current, after };
}

export function formatStockBadge(f: StockForecast, unitName: string): string {
  return f.ok
    ? `在庫あり（現在個：${f.current.formatMaxFraction(1)}${unitName} / 残り：${f.after.formatMaxFraction(1)}${unitName}）`
    : `在庫不足（現在個：${f.current.formatMaxFraction(1)}${unitName} / 不足：${f.after.abs().formatMaxFraction(1)}${unitName}）`;
}
