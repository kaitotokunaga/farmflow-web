// 責務: 仕入一覧の URL 条件の読み書き、明細のキャプション、合計の文。WinUI 版 DocumentLineDetailDisplay・DisplayLabels.ForCountAmountSummary と同じ文言。純粋関数（今日は引数）
import { z } from "zod";
import { Id } from "@/core/id";
import { addDays, addMonths } from "@/core/date-only";
import { Decimal } from "@/core/decimal";
import type { DateOnly } from "@/core/primitives";
import { totalLines } from "@/core/document-amounts";
import { type PricingMode, type WeightStatus } from "./purchase-amounts";

export type ListView = "lines" | "documents";
export type SettledFilter = "unsettled" | "settled";
export type PurchaseListFilter = {
  view: ListView;
  from: DateOnly;
  to: DateOnly;
  partnerId: string | null;
  weight: WeightStatus | null;
  settled: SettledFilter | null;
  unpriced: boolean;
  q: string;
  page: number;
};

const Q_MAX = 100;
const isDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && addDays(s, 0) === s;
const monthStart = (d: DateOnly) => `${d.slice(0, 7)}-01`;
const monthEnd = (d: DateOnly) => addDays(addMonths(monthStart(d), 1), -1);

export function periodPreset(today: DateOnly, monthsBack: 0 | 1 | 2): { from: DateOnly; to: DateOnly } {
  const m = addMonths(monthStart(today), -monthsBack);
  return { from: m, to: monthEnd(m) };
}

export function defaultListFilter(today: DateOnly): PurchaseListFilter {
  return {
    view: "lines",
    ...periodPreset(today, 0),
    partnerId: null,
    weight: null,
    settled: null,
    unpriced: false,
    q: "",
    page: 1,
  };
}

const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
// 項目ごとに不正なら undefined（= 既定）
export const pick = <T>(schema: z.ZodType<T>, v: string | string[] | undefined): T | undefined => {
  const r = schema.safeParse(first(v));
  return r.success ? r.data : undefined;
};
const dateSchema = z.string().refine(isDate);

export type Query = Record<string, string | string[] | undefined>;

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

export function parseListFilter(query: Query, today: DateOnly): PurchaseListFilter {
  const def = defaultListFilter(today);
  const { from, to } = parsePeriod(query, today);
  return {
    view: pick(z.enum(["lines", "documents"]), query.view) ?? def.view,
    from,
    to,
    partnerId: pick(Id, query.partner) ?? null,
    weight: pick(z.enum(["confirmed", "not_applicable", "unconfirmed"]), query.weight) ?? null,
    settled: pick(z.enum(["unsettled", "settled"]), query.settled) ?? null,
    unpriced: first(query.unpriced) === "1",
    q: parseKeyword(query),
    page: parsePage(query),
  };
}

export function toListQuery(filter: PurchaseListFilter, today: DateOnly): string {
  const def = defaultListFilter(today);
  const p = new URLSearchParams();
  if (filter.view !== def.view) p.set("view", filter.view);
  if (filter.from !== def.from) p.set("from", filter.from);
  if (filter.to !== def.to) p.set("to", filter.to);
  if (filter.partnerId) p.set("partner", filter.partnerId);
  if (filter.weight) p.set("weight", filter.weight);
  if (filter.settled) p.set("settled", filter.settled);
  if (filter.unpriced) p.set("unpriced", "1");
  if (filter.q) p.set("q", filter.q);
  if (filter.page !== 1) p.set("page", String(filter.page));
  return p.toString();
}

/** view・page 以外が既定と違うか */
export function isFiltered(filter: PurchaseListFilter, today: DateOnly): boolean {
  return toListQuery({ ...filter, view: "lines", page: 1 }, today) !== "";
}

export function itemSpecLabel(itemName: string, specName: string | null): string {
  return specName === null ? itemName : `${itemName}：${specName}`;
}

const qty = (n: Decimal, unit: string) => `${n.formatMaxFraction(3)}${unit}`;

export function lineCaption(line: {
  pricingMode: PricingMode;
  unitName: string;
  grossQuantity: Decimal | null;
  quantity: Decimal | null;
  auxiliaries: readonly { name: string; unitName: string; quantity: Decimal }[];
}): string {
  const u = line.unitName;
  const base =
    line.pricingMode === "weight_settlement"
      ? `総重量 ${qty(line.grossQuantity ?? Decimal.ZERO, u)}／清算重量 ${line.quantity === null ? "未確定" : qty(line.quantity, u)}`
      : qty(line.quantity ?? Decimal.ZERO, u);
  const aux = line.auxiliaries
    .filter((a) => !a.quantity.isZero())
    .map((a) => `${a.name} ${qty(a.quantity, a.unitName)}`);
  return aux.length === 0 ? base : `${base}（${aux.join("、")}）`;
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
