// 責務: 在庫の状態（不足・過多・小・適正）と、カードの棒・内訳の棒の割合。純粋関数
import type { Decimal } from "@/core/decimal";

export type StockStatus = "negative" | "low" | "over" | "normal";

export const STOCK_STATUS_LABEL: Record<StockStatus, string> = {
  negative: "不足",
  over: "在庫過多",
  low: "在庫小",
  normal: "適正",
};

export type Threshold = { low: Decimal | null; max: Decimal | null };

const positive = (d: Decimal | null): d is Decimal => d !== null && d.sign() > 0;
const clamp01 = (n: number) => Math.min(1, Math.max(0, n));
const ratio = (part: Decimal, total: Decimal) => clamp01(Number(part.toString()) / Number(total.toString()));

export function stockStatus(quantity: Decimal, t: Threshold): StockStatus {
  if (quantity.sign() < 0) return "negative";
  if (positive(t.max) && quantity.compare(t.max) > 0) return "over";
  if (positive(t.low) && quantity.compare(t.low) < 0) return "low";
  return "normal";
}

export function stockBar(quantity: Decimal, t: Threshold): { ratio: number; lowMark: number | null } | null {
  if (!positive(t.max)) return null;
  return { ratio: ratio(quantity, t.max), lowMark: positive(t.low) ? ratio(t.low, t.max) : null };
}

export function shareRatio(part: Decimal, total: Decimal): number {
  return total.sign() <= 0 ? 0 : ratio(part, total);
}
