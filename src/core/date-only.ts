// 責務: DateOnly（"YYYY-MM-DD"）の日付計算。Web 版のみ（C# の DateOnly のメソッドの代わり。設計書 §5.4）
import type { DateOnly } from "./primitives";

/** C# の `default(DateOnly)`。「未設定」はこの値で表す。 */
export const DEFAULT_DATE_ONLY: DateOnly = "0001-01-01";

// Date.UTC は 0〜99 年を 1900 年代に読み替えるため setUTCFullYear で組む
function utc(y: number, m: number, d: number): Date {
  const t = new Date(0);
  t.setUTCFullYear(y, m - 1, d);
  return t;
}

function parse(d: DateOnly): Date {
  const [y, m, day] = d.split("-").map(Number);
  return utc(y, m, day);
}

function format(t: Date): DateOnly {
  return dateOnly(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate());
}

export function dateOnly(y: number, m: number, d: number): DateOnly {
  return `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

export function addDays(d: DateOnly, n: number): DateOnly {
  const t = parse(d);
  t.setUTCDate(t.getUTCDate() + n);
  return format(t);
}

/** C# の AddMonths と同じく、存在しない日は月末に寄せる。 */
export function addMonths(d: DateOnly, n: number): DateOnly {
  const t = parse(d);
  const day = t.getUTCDate();
  const first = utc(t.getUTCFullYear(), t.getUTCMonth() + 1 + n, 1);
  const last = utc(first.getUTCFullYear(), first.getUTCMonth() + 2, 0).getUTCDate();
  return dateOnly(first.getUTCFullYear(), first.getUTCMonth() + 1, Math.min(day, last));
}

/** 0=日曜（C# の DayOfWeek）。 */
export function dayOfWeek(d: DateOnly): number {
  return parse(d).getUTCDay();
}

/** "yyyyMM" */
export function toYearMonth(d: DateOnly): string {
  return d.slice(0, 4) + d.slice(5, 7);
}

/** C# の `default(DateTime)`／`default(DateTimeOffset)`（0001-01-01T00:00:00Z）。 */
export function defaultDateTime(): Date {
  return utc(1, 1, 1);
}

/** C# の `DateOnly.ToDateTime(TimeOnly.MinValue)`／`DateTime.Today`。業務日は JST（設計書 §5.3）なので JST の 0 時。 */
export function toJstMidnight(d: DateOnly): Date {
  return new Date(`${d}T00:00:00+09:00`);
}

/** C# の `DateOnly.FromDateTime(DateTime.Today)`。業務日は JST なので、その時点の JST の暦日 */
export function todayJst(now: Date): DateOnly {
  const jst = new Date(now.getTime() + 9 * 60 * 60 * 1000);
  return dateOnly(jst.getUTCFullYear(), jst.getUTCMonth() + 1, jst.getUTCDate());
}

/** 画面に文字で出す日付 "yyyy/MM/dd"（WinUI と同じ。ADR 014） */
export function formatDateSlash(d: DateOnly): string {
  return d.replaceAll("-", "/");
}
