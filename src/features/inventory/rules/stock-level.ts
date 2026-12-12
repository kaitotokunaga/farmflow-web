// 責務: 在庫の状態（不足・過多・小・適正）と、カードの棒・内訳の棒の割合。純粋関数
import type { Decimal } from "@/core/decimal";
import type { InventoryMode } from "./inventory-query";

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
const rawRatio = (part: Decimal, total: Decimal) => Number(part.toString()) / Number(total.toString());

export function stockStatus(quantity: Decimal, t: Threshold): StockStatus {
  if (quantity.sign() < 0) return "negative";
  if (positive(t.max) && quantity.compare(t.max) > 0) return "over";
  if (positive(t.low) && quantity.compare(t.low) < 0) return "low";
  return "normal";
}

export type StockBar = { ratio: number; lowMark: number | null };

/** 閾値の棒（WinUI CreateThresholdBar）。上限が無ければ空の溝。下限の印は 0 < 下限÷上限 <= 1 のときだけ */
export function stockBar(quantity: Decimal, t: Threshold): StockBar {
  if (!positive(t.max)) return { ratio: 0, lowMark: null };
  const mark = positive(t.low) ? rawRatio(t.low, t.max) : 0;
  return { ratio: clamp01(rawRatio(quantity, t.max)), lowMark: mark > 0 && mark <= 1 ? mark : null };
}

/** カードの棒。品目×規格は上限が無ければ棒なし（SPEC-004） */
export const cardBar = (mode: InventoryMode, quantity: Decimal, t: Threshold): StockBar | null =>
  mode === "spec" && !positive(t.max) ? null : stockBar(quantity, t);

/** 割合の棒: |内訳| ÷ |全体|（全体が 0 なら 0）を 0〜1 に収める */
export function shareRatio(part: Decimal, total: Decimal): number {
  return total.isZero() ? 0 : clamp01(rawRatio(part.abs(), total.abs()));
}
