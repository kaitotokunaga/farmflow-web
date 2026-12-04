// 責務: 取引ヘッダの外税／内税合計の表示用テキスト。WinUI 版 DocumentTotalsDisplay（FarmFlow.Domain/Services/DocumentTotalsDisplay.cs）
import { UnitPriceTaxMode } from "../enums/domain-enums";

const nf = new Intl.NumberFormat("ja-JP");
// Intl は -0 を "-0" と出すが .NET の N0 は "0"。+ 0 で -0 を 0 にする
const n0 = { format: (n: number): string => nf.format(n + 0) };

export function format(taxExcludedTotal: number, taxIncludedTotal: number): string {
  const hasExclusive = taxExcludedTotal !== 0;
  const hasInclusive = taxIncludedTotal !== 0;
  if (hasExclusive && hasInclusive)
    return `外税 ${n0.format(taxExcludedTotal)} 円／内税 ${n0.format(taxIncludedTotal)} 円`;
  if (hasInclusive) return `内税 ${n0.format(taxIncludedTotal)} 円`;
  return `外税 ${n0.format(taxExcludedTotal)} 円`;
}

export function formatLines(taxExcluded: number, taxIncluded: number): string[] {
  const lines: string[] = [];
  if (taxExcluded !== 0) lines.push(`外税 ${n0.format(taxExcluded)} 円`);
  if (taxIncluded !== 0) lines.push(`内税 ${n0.format(taxIncluded)} 円`);
  if (lines.length === 0) lines.push("外税 0 円");
  return lines;
}

export const formatLineAmount = (amount: number, mode: UnitPriceTaxMode): string =>
  `${mode === UnitPriceTaxMode.Inclusive ? "内税" : "外税"} ${n0.format(amount)} 円`;

export const isMixed = (taxExcludedTotal: number, taxIncludedTotal: number): boolean =>
  taxExcludedTotal !== 0 && taxIncludedTotal !== 0;

export const isInclusiveOnly = (taxExcludedTotal: number, taxIncludedTotal: number): boolean =>
  taxExcludedTotal === 0 && taxIncludedTotal !== 0;
