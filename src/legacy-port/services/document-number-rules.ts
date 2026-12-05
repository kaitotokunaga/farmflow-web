// 責務: 伝票番号 {区分}-{yyyyMM}-{連番} の年月部分の判定。対象日の年月が変わったら再採番する。WinUI 版 DocumentNumberRules（FarmFlow.Domain/Services/DocumentNumberRules.cs）
import { DEFAULT_DATE_ONLY, toYearMonth } from "@/core/date-only";
import type { DateOnly } from "@/core/primitives";

/** 番号から yyyyMM 部分を取り出す。形式が違えば null。 */
export function tryReadPeriod(documentNumber: string | null): string | null {
  if (documentNumber === null || documentNumber.trim() === "") return null;
  const parts = documentNumber.split("-");
  if (parts.length !== 3) return null;
  const period = parts[1];
  if (period.length !== 6) return null;
  for (const c of period) {
    if (c < "0" || c > "9") return null;
  }
  return period;
}

/** 既存番号の年月と対象日の年月がずれていれば true。番号が空または想定形式でない場合は false。 */
export function needsRenumber(documentNumber: string | null, targetDate: DateOnly): boolean {
  if (targetDate === DEFAULT_DATE_ONLY) return false;
  const period = tryReadPeriod(documentNumber);
  if (period === null) return false;
  return period !== toYearMonth(targetDate);
}
