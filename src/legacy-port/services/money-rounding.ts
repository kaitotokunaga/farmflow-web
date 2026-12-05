// 責務: 金額・税額の端数処理と、税率・端数規則の日付時点の解決。WinUI 版 MoneyRounding（FarmFlow.Domain/Services/MoneyRounding.cs）
import { Decimal } from "@/core/decimal";
import { RoundingMethod, RoundingTarget } from "../enums/domain-enums";
import type { ConsumptionTaxRate, RoundingRule, TaxCategory } from "../entities/masters";
import type { DateOnly } from "@/core/primitives";

const INT32_MIN = -(2n ** 31n);
const INT32_MAX = 2n ** 31n - 1n;

/** C# の `(int)Math.Floor/Ceiling/Round(value)` に相当。int32 の外は RangeError（C# の OverflowException）。 */
export function round(value: Decimal, method: RoundingMethod): number {
  return roundQuotient(value, Decimal.ONE, method);
}

/**
 * numerator ÷ denominator を丸めて円の整数にする。割り算の結果を Decimal として持たず、整数の商と余りで丸める（設計書 §5.1）。
 * 分母 0 と int32 の外は RangeError。
 *
 * C# の `/ 100m` を含む式は分母に畳み込み、ここで一度だけ丸める。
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
  if (method === RoundingMethod.Floor) {
    if (r !== 0n && n < 0n) q -= 1n;
  } else if (method === RoundingMethod.Ceiling) {
    if (r !== 0n && n > 0n) q += 1n;
  } else if (2n * (r < 0n ? -r : r) >= d) {
    q += n < 0n ? -1n : 1n; // 0 から遠い方
  }
  if (q < INT32_MIN || q > INT32_MAX) throw new RangeError(`円の整数（int32）に収まりません: ${q}`);
  return Number(q);
}

/** 日付時点の消費税率（%）。税率区分がない・税率 0 区分・該当歴代なしは 0。 */
export function resolveTaxRatePercent(
  taxCategoryId: string,
  asOf: DateOnly,
  categories: readonly TaxCategory[],
  rates: readonly ConsumptionTaxRate[],
): Decimal {
  const category = categories.find((c) => c.id === taxCategoryId);
  if (!category || category.isZeroRate) return Decimal.ZERO;
  const latest = latestOnOrBefore(
    rates.filter((r) => r.taxCategoryId === taxCategoryId),
    asOf,
  );
  return latest?.ratePercent ?? Decimal.ZERO;
}

/** 請求／支払の税額端数は発行日時点の歴代。規則がなければ Receivable は Ceiling、それ以外は Floor。 */
export function resolveRoundingMethod(
  rules: readonly RoundingRule[],
  target: RoundingTarget,
  asOf: DateOnly,
): RoundingMethod {
  const latest = latestOnOrBefore(
    rules.filter((r) => r.target === target),
    asOf,
  );
  return latest?.method ?? (target === RoundingTarget.Receivable ? RoundingMethod.Ceiling : RoundingMethod.Floor);
}

// DateOnly は "YYYY-MM-DD" なので文字列比較で日付順になる。同日が複数なら先のもの（C# の安定ソート + FirstOrDefault と同じ）
function latestOnOrBefore<T extends { effectiveFrom: DateOnly }>(items: readonly T[], asOf: DateOnly): T | undefined {
  let best: T | undefined;
  for (const item of items) {
    if (item.effectiveFrom <= asOf && (!best || item.effectiveFrom > best.effectiveFrom)) best = item;
  }
  return best;
}
