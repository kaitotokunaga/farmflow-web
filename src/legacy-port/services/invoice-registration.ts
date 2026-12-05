// 責務: 適格請求書発行事業者番号の検証と正規化。WinUI 版 InvoiceRegistration（FarmFlow.Domain/Services/InvoiceRegistration.cs）
import { isNullOrWhiteSpace } from "@/core/strings";

// C# の char.IsDigit（Unicode の Nd）を UTF-16 コード単位ごとに見る
const isDigit = (c: string): boolean => /^\p{Nd}$/u.test(c);
const allDigits = (s: string): boolean => s.split("").every(isDigit);

export function isValidNumber(number: string | null): boolean {
  if (isNullOrWhiteSpace(number)) return false;
  const t = number.trim();
  return t.length === 14 && t[0] === "T" && allDigits(t.slice(1));
}

export function isValidDigits(digits: string | null): boolean {
  return !isNullOrWhiteSpace(digits) && digits.length === 13 && allDigits(digits);
}

export function normalize(number: string | null): string | null {
  if (isNullOrWhiteSpace(number)) return null;
  const trimmed = number.trim().toUpperCase();
  if (trimmed.startsWith("T") && trimmed.length > 1 && allDigits(trimmed.slice(1))) return trimmed;
  if (allDigits(trimmed)) return "T" + trimmed;
  return trimmed;
}

/** 保存用。数字だけ取り出して T を付与。 */
export function fromDigits(digits: string | null): string | null {
  if (isNullOrWhiteSpace(digits)) return null;
  const d = digits.split("").filter(isDigit).join("");
  return d.length === 0 ? null : "T" + d;
}

/** 表示用。先頭の T を除いた数字。 */
export function digitsOnly(number: string | null): string {
  if (isNullOrWhiteSpace(number)) return "";
  let t = number.trim();
  if (t.startsWith("T") || t.startsWith("t")) t = t.slice(1);
  return t.split("").filter(isDigit).join("");
}
