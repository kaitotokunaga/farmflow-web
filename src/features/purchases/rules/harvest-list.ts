// 責務: 収穫一覧の URL 条件の読み書き、明細の見出し、品目別数量の文。純粋関数（今日は引数）
import { z } from "zod";
import type { Decimal } from "@/core/decimal";
import type { DateOnly } from "@/core/primitives";
import { parseKeyword, parsePage, parsePeriod, periodPreset, pick } from "./purchase-list";

export type HarvestListFilter = {
  from: DateOnly;
  to: DateOnly;
  categoryId: string | null;
  specId: string | null;
  q: string;
  page: number;
};

export function defaultHarvestFilter(today: DateOnly): HarvestListFilter {
  return { ...periodPreset(today, 0), categoryId: null, specId: null, q: "", page: 1 };
}

export function parseHarvestFilter(
  query: Record<string, string | string[] | undefined>,
  today: DateOnly,
): HarvestListFilter {
  const categoryId = pick(z.guid(), query.category) ?? null;
  return {
    ...parsePeriod(query, today),
    categoryId,
    // 区分が無ければ品目は無視
    specId: categoryId ? (pick(z.guid(), query.spec) ?? null) : null,
    q: parseKeyword(query),
    page: parsePage(query),
  };
}

export function toHarvestQuery(filter: HarvestListFilter, today: DateOnly): string {
  const def = defaultHarvestFilter(today);
  const p = new URLSearchParams();
  if (filter.from !== def.from) p.set("from", filter.from);
  if (filter.to !== def.to) p.set("to", filter.to);
  if (filter.categoryId) p.set("category", filter.categoryId);
  if (filter.specId) p.set("spec", filter.specId);
  if (filter.q) p.set("q", filter.q);
  if (filter.page !== 1) p.set("page", String(filter.page));
  return p.toString();
}

export const harvestLineTitle = (categoryName: string, itemSpec: string): string =>
  `${categoryName.trim() === "" ? "-" : categoryName} ${itemSpec}`;

export type SpecQuantityTotal = { label: string; unitName: string; quantity: Decimal };

export const specQuantityText = (t: SpecQuantityTotal): string =>
  `${t.label} ${t.quantity.formatMaxFraction(3)}${t.unitName}`;
