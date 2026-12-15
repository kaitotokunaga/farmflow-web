// 責務: 金額・税額の端数処理と、税率・端数規則の日付時点の解決。WinUI 版 MoneyRounding と同じ結果
import { Decimal } from "./decimal";
import type { DateOnly } from "./primitives";

// DB の enum（rounding_method・rounding_target）と同じ値
export type RoundingMethod = "floor" | "ceiling" | "round_half_up";
export type RoundingTarget = "payable" | "receivable";

const INT32_MIN = -(2n ** 31n);
const INT32_MAX = 2n ** 31n - 1n;

/** 円の整数に丸める。int32 の外は RangeError。 */
export function roundYen(value: Decimal, method: RoundingMethod): number {
  return roundQuotient(value, Decimal.ONE, method);
}

/**
 * numerator ÷ denominator を丸めて円の整数にする。割り算の結果を Decimal として持たず、整数の商と余りで丸める。
 * 分母 0 と int32 の外は RangeError。
 *
 * ÷100 などは分母に畳み込み、ここで一度だけ丸める。
 * 例: 税 = 税込額 × 率 ÷ (100+率)、税込額 = 内税 + 外税×(100+率)/100 のとき
 *   分子 = |内税×100 + 外税×(100+率)| × 率、分母 = 100×(100+率)
 */
export function roundQuotient(numerator: Decimal, denominator: Decimal, method: RoundingMethod): number {
  if (denominator.isZero()) throw new RangeError("分母が 0 です");
  // 値 = (a.units / 10^a.scale) / (b.units / 10^b.scale) = n / d。d を正にそろえる
  let n = numerator.units * 10n ** BigInt(denominator.scale);
  let d = denominator.units * 10n ** BigInt(numerator.scale);
  if (d < 0n) {
    n = -n;
    d = -d;
  }
  let q = n / d; // 0 方向への切り捨て。r の符号は n と同じ
  const r = n % d;
  if (method === "floor") {
    if (r !== 0n && n < 0n) q -= 1n;
  } else if (method === "ceiling") {
    if (r !== 0n && n > 0n) q += 1n;
  } else if (2n * (r < 0n ? -r : r) >= d) {
    q += n < 0n ? -1n : 1n; // 0 から遠い方
  }
  if (q < INT32_MIN || q > INT32_MAX) throw new RangeError(`円の整数（int32）に収まりません: ${q}`);
  return Number(q);
}

/** 日付時点の消費税率（%）。税率区分がない・税率 0 の区分・該当する歴代がなければ 0。rates はその区分の歴代 */
export function resolveTaxRatePercent(
  taxCategory: { isZeroRate: boolean } | undefined,
  rates: readonly { effectiveFrom: DateOnly; ratePercent: Decimal }[],
  asOf: DateOnly,
): Decimal {
  if (!taxCategory || taxCategory.isZeroRate) return Decimal.ZERO;
  return latestOnOrBefore(rates, asOf)?.ratePercent ?? Decimal.ZERO;
}

/** 請求／支払の税額端数は発行日時点の歴代。規則がなければ請求は切上、支払は切捨 */
export function resolveRoundingMethod(
  rules: readonly { target: RoundingTarget; effectiveFrom: DateOnly; method: RoundingMethod }[],
  target: RoundingTarget,
  asOf: DateOnly,
): RoundingMethod {
  const latest = latestOnOrBefore(
    rules.filter((r) => r.target === target),
    asOf,
  );
  return latest?.method ?? (target === "receivable" ? "ceiling" : "floor");
}

// DateOnly は "YYYY-MM-DD" なので文字列比較で日付順になる。同日が複数なら先のもの
function latestOnOrBefore<T extends { effectiveFrom: DateOnly }>(items: readonly T[], asOf: DateOnly): T | undefined {
  let best: T | undefined;
  for (const item of items) {
    if (item.effectiveFrom <= asOf && (!best || item.effectiveFrom > best.effectiveFrom)) best = item;
  }
  return best;
}

/** 偶数丸め（銀行丸め。C# Math.Round の既定）で整数にする。範囲は確かめない（呼ぶ側の検証で止める） */
export function roundHalfEven(value: Decimal): number {
  const d = 10n ** BigInt(value.scale);
  let q = value.units / d; // 0 方向への切り捨て
  const r = value.units % d;
  const twice = 2n * (r < 0n ? -r : r);
  if (twice > d || (twice === d && q % 2n !== 0n)) q += value.units < 0n ? -1n : 1n;
  return Number(q);
}
