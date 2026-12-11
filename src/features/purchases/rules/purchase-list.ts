// 責務: 仕入一覧の URL 条件の読み書き、明細のキャプション。WinUI 版 DocumentLineDetailDisplay と同じ文言。純粋関数（今日は引数）
import { z } from "zod";
import { Id } from "@/core/id";
import { Decimal } from "@/core/decimal";
import type { DateOnly } from "@/core/primitives";
import { parseKeyword, parsePage, parsePeriod, periodPreset, pick, first, type Query } from "@/core/list-query";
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
