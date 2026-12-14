// 責務: 請求／支払の一覧の URL 条件の読み書きと、決済ステータスの選択肢・サマリの前月比。純粋関数（今日は引数）。WinUI SettlementUnitListPage と同じ選択肢・文字列
import { z } from "zod";

import { Decimal, formatN0 } from "@/core/decimal";
import { Id } from "@/core/id";
import { parseKeyword, parsePage, parsePeriod, periodPreset, pick, type Query } from "@/core/list-query";
import type { DateOnly } from "@/core/primitives";

const STATUSES = ["open", "paid", "needs_settlement", "undelivered", "delivered", "needs_redelivery"] as const;
export type SettlementStatusFilter = (typeof STATUSES)[number];

export type SettlementListFilter = {
  from: DateOnly;
  to: DateOnly;
  partnerId: string | null;
  status: SettlementStatusFilter | null;
  q: string;
  page: number;
};

/** 決済ステータスの絞り込み（WinUI List.xaml.cs EnsureFilterDefaults の並び） */
export const STATUS_OPTIONS: readonly { value: SettlementStatusFilter | null; label: string }[] = [
  { value: null, label: "すべて" },
  { value: "open", label: "未決済" },
  { value: "paid", label: "決済済み" },
  { value: "needs_settlement", label: "要精算" },
  { value: "undelivered", label: "未交付" },
  { value: "delivered", label: "交付済" },
  { value: "needs_redelivery", label: "再交付必要" },
];

export const defaultSettlementListFilter = (today: DateOnly): SettlementListFilter => ({
  ...periodPreset(today, 0),
  partnerId: null,
  status: null,
  q: "",
  page: 1,
});

export function parseSettlementListFilter(query: Query, today: DateOnly): SettlementListFilter {
  return {
    ...parsePeriod(query, today),
    partnerId: pick(Id, query.partner) ?? null,
    status: pick(z.enum(STATUSES), query.status) ?? null,
    q: parseKeyword(query),
    page: parsePage(query),
  };
}

export function toSettlementListQuery(filter: SettlementListFilter, today: DateOnly): string {
  const def = defaultSettlementListFilter(today);
  const p = new URLSearchParams();
  if (filter.from !== def.from) p.set("from", filter.from);
  if (filter.to !== def.to) p.set("to", filter.to);
  if (filter.partnerId) p.set("partner", filter.partnerId);
  if (filter.status) p.set("status", filter.status);
  if (filter.q) p.set("q", filter.q);
  if (filter.page !== 1) p.set("page", String(filter.page));
  return p.toString();
}

/** サマリの前月比（WinUI SummaryTrend）。差の絶対値と向き */
export function summaryTrend(delta: number, unit: "count" | "amount") {
  const abs = Math.abs(delta);
  return {
    text: unit === "count" ? `${abs} 件` : `${formatN0(Decimal.fromInt(abs))} 円`,
    direction: delta > 0 ? ("up" as const) : delta < 0 ? ("down" as const) : ("flat" as const),
  };
}
