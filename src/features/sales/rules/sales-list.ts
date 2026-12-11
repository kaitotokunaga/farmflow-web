// 責務: 販売一覧の URL 条件の読み書き、明細・加算のキャプション、仕入先名の連結。純粋関数（今日は引数）
import { z } from "zod";
import { Id } from "@/core/id";
import { Decimal, formatN0 } from "@/core/decimal";
import type { DateOnly } from "@/core/primitives";
import { parseKeyword, parsePage, parsePeriod, periodPreset, pick, first, type Query } from "@/core/list-query";

export type SalesListView = "lines" | "documents";
export type ShippingStatus = "pending" | "shipped";
export type SettledFilter = "unsettled" | "settled";
export type SalesListFilter = {
  view: SalesListView;
  from: DateOnly;
  to: DateOnly;
  customerId: string | null;
  shipping: ShippingStatus | null;
  settled: SettledFilter | null;
  unpriced: boolean;
  q: string;
  page: number;
};

export const SHIPPING_LABEL: Record<ShippingStatus, string> = { pending: "未出荷", shipped: "出荷済" };
export const SETTLED_LABEL: Record<SettledFilter, string> = { unsettled: "未算入", settled: "算入済" };

export function defaultSalesListFilter(today: DateOnly): SalesListFilter {
  return {
    view: "lines",
    ...periodPreset(today, 0),
    customerId: null,
    shipping: null,
    settled: null,
    unpriced: false,
    q: "",
    page: 1,
  };
}

export function parseSalesListFilter(query: Query, today: DateOnly): SalesListFilter {
  const { from, to } = parsePeriod(query, today);
  return {
    view: pick(z.enum(["lines", "documents"]), query.view) ?? "lines",
    from,
    to,
    customerId: pick(Id, query.customer) ?? null,
    shipping: pick(z.enum(["pending", "shipped"]), query.shipping) ?? null,
    settled: pick(z.enum(["unsettled", "settled"]), query.settled) ?? null,
    unpriced: first(query.unpriced) === "1",
    q: parseKeyword(query),
    page: parsePage(query),
  };
}

export function toSalesListQuery(filter: SalesListFilter, today: DateOnly): string {
  const def = defaultSalesListFilter(today);
  const p = new URLSearchParams();
  if (filter.view !== def.view) p.set("view", filter.view);
  if (filter.from !== def.from) p.set("from", filter.from);
  if (filter.to !== def.to) p.set("to", filter.to);
  if (filter.customerId) p.set("customer", filter.customerId);
  if (filter.shipping) p.set("shipping", filter.shipping);
  if (filter.settled) p.set("settled", filter.settled);
  if (filter.unpriced) p.set("unpriced", "1");
  if (filter.q) p.set("q", filter.q);
  if (filter.page !== 1) p.set("page", String(filter.page));
  return p.toString();
}

/** view・page 以外が既定と違うか */
export function isSalesFiltered(filter: SalesListFilter, today: DateOnly): boolean {
  return toSalesListQuery({ ...filter, view: "lines", page: 1 }, today) !== "";
}

const qty = (n: Decimal, unit: string) => `${n.formatMaxFraction(3)}${unit}`;

export function salesLineCaption(line: {
  unitName: string;
  quantity: Decimal;
  auxiliaries: readonly { name: string; unitName: string; quantity: Decimal }[];
}): string {
  const base = qty(line.quantity, line.unitName);
  const aux = line.auxiliaries
    .filter((a) => !a.quantity.isZero())
    .map((a) => `${a.name} ${qty(a.quantity, a.unitName)}`);
  return aux.length === 0 ? base : `${base}（${aux.join("、")}）`;
}

export function surchargeCaption(s: { name: string | null; unitPrice: number | null }): string | null {
  if (s.name === null || s.unitPrice === null) return null;
  return `${s.name} ${formatN0(Decimal.fromInt(s.unitPrice))}円`;
}

export function supplierNames(names: readonly string[]): string {
  return names.length === 0 ? "-" : [...new Set(names)].join("、");
}

/** 取引ごとの詳細 1 行目: 仕入先 品目（仕入先が無ければ `- 品目`） */
export const documentDetailTitle = (suppliers: readonly string[], title: string): string =>
  `${supplierNames(suppliers)} ${title}`;
