// 責務: 一覧画面（仕入・販売）で共通の URL 条件の読み取り（期間・キーワード・ページ）と、表示の文（品目・取引先・単価・合計）。純粋関数（今日は引数）
import { z } from "zod";
import { addDays, addMonths } from "@/core/date-only";
import type { Decimal } from "@/core/decimal";
import { totalLines } from "@/core/document-amounts";
import type { DateOnly } from "@/core/primitives";

export type Query = Record<string, string | string[] | undefined>;

const Q_MAX = 100;
const isDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && addDays(s, 0) === s;
const monthStart = (d: DateOnly) => `${d.slice(0, 7)}-01`;
const monthEnd = (d: DateOnly) => addDays(addMonths(monthStart(d), 1), -1);
const dateSchema = z.string().refine(isDate);

export function periodPreset(today: DateOnly, monthsBack: 0 | 1 | 2): { from: DateOnly; to: DateOnly } {
  const m = addMonths(monthStart(today), -monthsBack);
  return { from: m, to: monthEnd(m) };
}

/** 「全期間」（ホームの件数など、期間で絞らない読み取り用） */
export const ALL_PERIOD: { from: DateOnly; to: DateOnly } = { from: "2000-01-01", to: "2099-12-31" };

export const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
// 項目ごとに不正なら undefined（= 既定）
export const pick = <T>(schema: z.ZodType<T>, v: string | string[] | undefined): T | undefined => {
  const r = schema.safeParse(first(v));
  return r.success ? r.data : undefined;
};

/** 期間（from・to）。片方だけ有効なら、無い側を既定でなくその月に寄せる */
export function parsePeriod(query: Query, today: DateOnly): { from: DateOnly; to: DateOnly } {
  const def = periodPreset(today, 0);
  const qFrom = pick(dateSchema, query.from);
  const qTo = pick(dateSchema, query.to);
  let from = qFrom ?? def.from;
  let to = qTo ?? def.to;
  if (from > to) {
    if (qFrom && !qTo) to = monthEnd(qFrom);
    else if (qTo && !qFrom) from = monthStart(qTo);
    else [from, to] = [to, from];
  }
  return { from, to };
}

export const parseKeyword = (query: Query): string => (first(query.q) ?? "").trim().slice(0, Q_MAX).trim();

export const parsePage = (query: Query): number =>
  pick(
    z.string().regex(/^\d+$/).transform(Number).pipe(z.number().int().min(1).max(Number.MAX_SAFE_INTEGER)),
    query.page,
  ) ?? 1;

/** LIKE のパターンに入れる文字列の \ % _ をエスケープする */
export const escapeLike = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

export function itemSpecLabel(itemName: string, specName: string | null): string {
  return specName === null ? itemName : `${itemName}：${specName}`;
}

export function partnerDetail(p: { phone: string | null; postalCode: string | null; address: string | null }): string {
  return [p.phone, p.postalCode, p.address].filter((s): s is string => !!s?.trim()).join(" / ");
}

export function unitPriceLabel(unitPrice: Decimal): string {
  return unitPrice.isZero() ? "単価未入力" : `${unitPrice.formatMaxFraction(4)} 円`;
}

export type ListSummary = { count: number; taxExcluded: number; taxIncluded: number; unconfirmedCount: number };

export function summaryText(s: ListSummary): string {
  const amount = totalLines({ taxExcluded: s.taxExcluded, taxIncluded: s.taxIncluded, unconfirmed: false }).join("／");
  const tail = s.unconfirmedCount > 0 ? `（うち未確定 ${s.unconfirmedCount} 件）` : "";
  return `${s.count} 件 / ${amount}${tail}`;
}
