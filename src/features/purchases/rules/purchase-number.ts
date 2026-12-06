// 責務: 仕入番号 P-{yyyyMM}-{連番} の組み立てと、対象日の年月がずれたときの再採番の判定。WinUI 版 DocumentNumberRules と同じ結果
import { toYearMonth } from "@/core/date-only";
import type { DateOnly } from "@/core/primitives";

/** 採番の年月（yyyyMM） */
export const periodOf = toYearMonth;

/** 連番は 3 桁に 0 埋め（1000 以上はそのまま） */
export function formatPurchaseNumber(date: DateOnly, sequence: number): string {
  return `P-${periodOf(date)}-${String(sequence).padStart(3, "0")}`;
}

/** 既存番号の年月が対象日とずれていれば true。番号が空・想定の形でなければ false */
export function needsRenumber(documentNumber: string | null, date: DateOnly): boolean {
  const m = /^[^-]*-(\d{6})-[^-]*$/.exec(documentNumber ?? "");
  return m !== null && m[1] !== periodOf(date);
}
