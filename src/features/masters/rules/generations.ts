// 責務: 世代（消費税率・端数処理）の採用と表示の規則（WinUI 版 GenerationStatus・DisplayLabels と同じ結果）
import { Decimal } from "@/core/decimal";
import type { DateOnly } from "@/core/primitives";
import { NON_TAXABLE_TAX_CATEGORY_ID } from "@/core/tax-categories";

export type GenerationStatus = "current" | "scheduled" | "past";
export const GENERATION_STATUS_LABEL: Record<GenerationStatus, string> = {
  current: "適用中",
  scheduled: "予約",
  past: "過去",
};

// DB の enum（rounding_target・rounding_method）と同じ値。rules は Drizzle を読まないので、rules の中の正はここだけ
export const ROUNDING_TARGETS = ["payable", "receivable"] as const;
export const ROUNDING_METHODS = ["floor", "ceiling", "round_half_up"] as const;
export type RoundingTarget = (typeof ROUNDING_TARGETS)[number];
export type RoundingMethod = (typeof ROUNDING_METHODS)[number];
export const ROUNDING_TARGET_LABEL: Record<RoundingTarget, string> = { payable: "支払", receivable: "請求" };
export const ROUNDING_METHOD_LABEL: Record<RoundingMethod, string> = {
  floor: "切捨",
  ceiling: "切上",
  round_half_up: "四捨五入",
};
/** 世代を足すときの方法の初期値（WinUI 版: 請求は切上、支払は切捨） */
export const DEFAULT_ROUNDING_METHOD: Record<RoundingTarget, RoundingMethod> = {
  payable: "floor",
  receivable: "ceiling",
};
/** 作業中の確認の対象 ID（WinUI 版 PresenceTargets.RoundingId と同じ固定値） */
export const ROUNDING_PRESENCE_ID: Record<RoundingTarget, string> = {
  payable: "00000000-0000-0000-0000-000000000021",
  receivable: "00000000-0000-0000-0000-000000000022",
};

/** 種まきの税率区分（非課税・軽減・標準）。税率0% の旗を変えない（WinUI 版 WellKnownTaxCategories） */
export const SEEDED_TAX_CATEGORY_IDS: readonly string[] = [
  NON_TAXABLE_TAX_CATEGORY_ID,
  "12121212-1212-1212-1212-121212121202",
  "12121212-1212-1212-1212-121212121203",
];

/** 今日までに始まった世代のうち最も新しい開始日 */
export function currentFrom(dates: readonly DateOnly[], today: DateOnly): DateOnly | null {
  return dates.filter((d) => d <= today).reduce<DateOnly | null>((max, d) => (max === null || d > max ? d : max), null);
}

export function classifyGeneration(from: DateOnly, today: DateOnly, current: DateOnly | null): GenerationStatus {
  if (from > today) return "scheduled";
  return from === current ? "current" : "past";
}

/** C# の `0.#`（小数 1 桁まで。0 から遠い方へ丸め、末尾の 0 は出さない） */
export function formatPercent(ratePercent: string): string {
  return Decimal.parse(ratePercent).formatMaxFraction(1);
}

const applied = <T extends { effectiveFrom: DateOnly }>(rows: readonly T[], today: DateOnly): T | undefined => {
  const from = currentFrom(
    rows.map((r) => r.effectiveFrom),
    today,
  );
  return rows.find((r) => r.effectiveFrom === from);
};

export function appliedTaxRateLabel(
  isZeroRate: boolean,
  rates: readonly { ratePercent: string; effectiveFrom: DateOnly }[],
  today: DateOnly,
): string {
  if (isZeroRate) return "税率0%";
  const r = applied(rates, today);
  return r ? `${formatPercent(r.ratePercent)}%（${r.effectiveFrom}〜）` : "適用中の税率なし";
}

export function appliedRoundingLabel(
  rules: readonly { method: RoundingMethod; effectiveFrom: DateOnly }[],
  today: DateOnly,
): string {
  const r = applied(rules, today);
  return r ? `${ROUNDING_METHOD_LABEL[r.method]}（${r.effectiveFrom}〜）` : "適用中なし";
}

/** 最も古い世代（初代）。消費税率の初代は取り消せない（WinUI 版 RemoveTaxRate） */
export function isInitialGeneration(from: DateOnly, all: readonly DateOnly[]): boolean {
  return all.every((d) => d >= from);
}
