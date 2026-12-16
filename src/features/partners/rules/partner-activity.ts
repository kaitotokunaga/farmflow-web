// 責務: 取引先の画面（一覧・詳細）の純粋な規則と文言（ログの種別・並び・金額の文・活動の文・絞り込みの URL 条件）。
//       WinUI 版 PartnerActivityService・DocumentTotalsDisplay・PartnerActivityListPage と同じ結果
import { z } from "zod";

import { formatDateSlash } from "@/core/date-only";
import { Decimal, formatN0, formatYen } from "@/core/decimal";
import { Id } from "@/core/id";
import { first, parseKeyword, parsePage, pick, type Query } from "@/core/list-query";
import type { DateOnly } from "@/core/primitives";

export const PARTNER_LOG_KINDS = [
  "purchase",
  "sales",
  "issue",
  "receivable",
  "payable",
  "receipt",
  "disbursement",
  "offset",
  "carryover",
] as const;
export type PartnerLogKind = (typeof PARTNER_LOG_KINDS)[number];

export const LOG_KIND_LABEL: Record<PartnerLogKind, string> = {
  purchase: "仕入",
  sales: "販売",
  issue: "出庫",
  receivable: "請求",
  payable: "支払",
  receipt: "入金",
  disbursement: "出金",
  offset: "相殺",
  carryover: "繰越",
};

/** 同じ日は物語の後（入出金）が上（PAS:176-183） */
export const SAME_DAY_RANK: Record<PartnerLogKind, number> = {
  purchase: 0,
  sales: 0,
  issue: 0,
  receivable: 1,
  payable: 1,
  offset: 2,
  carryover: 2,
  receipt: 3,
  disbursement: 3,
};

const cmp = <T>(a: T, b: T) => (a < b ? -1 : a > b ? 1 : 0);

/** 日付 → 同じ日の順位 → 作成時刻 → id の降順 */
export const comparePartnerLogs = (
  a: { date: string; kind: PartnerLogKind; createdAt: string; id: string },
  b: { date: string; kind: PartnerLogKind; createdAt: string; id: string },
): number =>
  cmp(b.date, a.date) ||
  SAME_DAY_RANK[b.kind] - SAME_DAY_RANK[a.kind] ||
  cmp(b.createdAt, a.createdAt) ||
  cmp(b.id, a.id);

const withCancelled = (title: string, cancelled: boolean) => (cancelled ? `${title}（取消済）` : title);

/** 入出金の行の種別。負は返金／返還、取消は後ろに「（取消済）」（PAS:237-280） */
export const cashLogTitle = (side: "receivable" | "payable", amount: number, cancelled: boolean): string =>
  withCancelled(side === "receivable" ? (amount < 0 ? "返金" : "入金") : amount < 0 ? "返還" : "出金", cancelled);

/** 入出金以外の行の種別。取消は後ろに「（取消済）」（相殺・繰越。PAS:236-276） */
export const logTitle = (kind: PartnerLogKind, cancelled: boolean): string =>
  withCancelled(LOG_KIND_LABEL[kind], cancelled);

/** 外税・内税の合計の文（WinUI DocumentTotalsDisplay.Format）。内税だけなら内税、ほかは外税（両方 0 は「外税 0 円」） */
export const documentTotalsText = (ex: number, inc: number): string =>
  ex !== 0 && inc !== 0
    ? `外税 ${formatYen(ex)}／内税 ${formatYen(inc)}`
    : inc !== 0
      ? `内税 ${formatYen(inc)}`
      : `外税 ${formatYen(ex)}`;

/** 仕入のログの金額。清算重量が未確定で両方 0 なら「未確定」 */
export const purchaseLogAmountText = (i: { ex: number; inc: number; unconfirmed: boolean }): string =>
  i.unconfirmed && i.ex === 0 && i.inc === 0 ? "未確定" : documentTotalsText(i.ex, i.inc);

/** 納品日の列（仕入だけ。ほかと納品日の無い仕入は「—」） */
export const logDeliveryDate = (d: DateOnly | null): string => (d ? formatDateSlash(d) : PARTNER_DETAIL_COPY.none);

/** 品目の行: 取引先名（販売は明細の仕入先、出庫は得意先。無ければ「-」）と品目（WinUI DocumentLineDetailDisplay.FormatSalesLine） */
export const logDetailTitle = (parties: readonly string[], item: string): string =>
  `${parties.length === 0 ? "-" : [...new Set(parties)].join("、")} ${item}`;

/** 番号の行き先。仕入は明細の品目の区分つき、入出金は充当先の請求／支払、相殺は請求側、繰越は先（side で請求か支払か。無ければ null） */
export function logHref(r: {
  kind: PartnerLogKind;
  id: string;
  categoryId?: string | null;
  unitId?: string | null;
  side?: "receivable" | "payable" | null;
}): string | null {
  switch (r.kind) {
    case "purchase":
      return r.categoryId ? `/purchases/${r.categoryId}/${r.id}` : null;
    case "sales":
    case "issue":
      return `/sales/${r.id}`;
    case "receivable":
      return `/invoices/${r.id}`;
    case "payable":
      return `/payments/${r.id}`;
    case "receipt":
      return r.unitId ? `/invoices/${r.unitId}` : null;
    case "disbursement":
      return r.unitId ? `/payments/${r.unitId}` : null;
    case "offset":
      return r.unitId ? `/invoices/${r.unitId}` : null;
    case "carryover":
      return r.unitId && r.side ? `/${r.side === "receivable" ? "invoices" : "payments"}/${r.unitId}` : null;
    default:
      return null;
  }
}

/** 正の額は赤（どちらかが正） */
export const isAlertAmount = (ex: number, inc = 0): boolean => ex > 0 || inc > 0;

const n0 = (n: number) => formatN0(Decimal.fromInt(n));
export const purchaseActivityText = (count: number, total: number) => `仕入 ${n0(count)}件 / 支払 ${n0(total)}円`;
export const salesActivityText = (count: number, total: number) => `販売 ${n0(count)}件 / 請求 ${n0(total)}円`;

// 文言（WinUI PartnerActivityListPage.xaml・DetailPage.xaml と同じ）
export const PARTNER_LIST_COPY = {
  title: "取引先一覧",
  purchaseCard: {
    title: "仕入",
    total: "支払総額",
    unconfirmed: "未算入合計",
    open: "未出金合計",
    leftover: "未充当出金合計",
  },
  salesCard: {
    title: "販売",
    total: "請求総額",
    unconfirmed: "未算入合計",
    open: "未入金合計",
    leftover: "未充当入金合計",
  },
  columns: { partner: "取引先", purchase: "仕入", sales: "販売", action: "操作" },
  cell: {
    purchase: { unconfirmed: "未算入", open: "未出金", leftover: "未充当出金" },
    sales: { unconfirmed: "未算入", open: "未入金", leftover: "未充当入金" },
  },
  empty: "該当する取引先はありません",
  filter: {
    title: "絞り込み条件",
    partner: "取引先",
    purchase: "仕入",
    sales: "販売",
    keyword: "キーワード",
    keywordPlaceholder: "取引先名",
    all: "すべて",
    needs: "要対応",
    clear: "条件をクリア",
    apply: "条件を適用",
  },
} as const;

export const PARTNER_DETAIL_COPY = {
  backLabel: "一覧へ",
  purchaseCard: { title: "仕入", total: "支払総額", unconfirmed: "未算入", open: "未出金", leftover: "未充当出金" },
  salesCard: { title: "販売", total: "請求総額", unconfirmed: "未算入", open: "未入金", leftover: "未充当入金" },
  refundButton: "返金",
  returnButton: "返還",
  columns: ["日付", "種別", "番号", "納品日", "詳細", "金額", "メモ"],
  empty: "この期間の履歴はありません",
  filter: {
    title: "ログの絞り込み",
    from: "開始",
    to: "終了",
    datePlaceholder: "年/月/日",
    clear: "条件をクリア",
    apply: "条件を適用",
  },
  none: "—",
} as const;

// 一覧の URL 条件
const NEEDS = z.enum(["all", "needs"]);
export type PartnerListFilter = {
  partnerId: string | null;
  purchase: "all" | "needs";
  sales: "all" | "needs";
  q: string;
};

export const parsePartnerListFilter = (query: Query): PartnerListFilter => ({
  partnerId: pick(Id, query.partner) ?? null,
  purchase: pick(NEEDS, query.purchase) ?? "all",
  sales: pick(NEEDS, query.sales) ?? "all",
  q: parseKeyword(query),
});

export function toPartnerListQuery(f: PartnerListFilter): string {
  const p = new URLSearchParams();
  if (f.partnerId) p.set("partner", f.partnerId);
  if (f.purchase !== "all") p.set("purchase", f.purchase);
  if (f.sales !== "all") p.set("sales", f.sales);
  if (f.q) p.set("q", f.q);
  return p.toString();
}

// 詳細のログの URL 条件
export type PartnerLogFilter = { kinds: PartnerLogKind[]; from: DateOnly | null; to: DateOnly | null; page: number };

const isDate = (s: string | undefined): s is string => s !== undefined && z.iso.date().safeParse(s).success;

export function parsePartnerLogFilter(query: Query): PartnerLogFilter {
  const wanted = new Set((first(query.kinds) ?? "").split(","));
  const picked = PARTNER_LOG_KINDS.filter((k) => wanted.has(k));
  const rawFrom = first(query.from);
  const rawTo = first(query.to);
  // 開始 > 終了は入れ替えない（WinUI は 0 件で「この期間の履歴はありません」）
  const from = isDate(rawFrom) ? (rawFrom as DateOnly) : null;
  const to = isDate(rawTo) ? (rawTo as DateOnly) : null;
  return { kinds: picked.length > 0 ? picked : [...PARTNER_LOG_KINDS], from, to, page: parsePage(query) };
}

/** 既定の値は書かない。open は詳細のダイアログを開く entry・refund の値（条件には入れない） */
export function toPartnerLogQuery(
  f: PartnerLogFilter,
  open?: { entry?: string; refund?: "receivable" | "payable" },
): string {
  const parts: string[] = [];
  const add = (k: string, v: string) => parts.push(`${k}=${encodeURIComponent(v)}`);
  if (f.kinds.length !== PARTNER_LOG_KINDS.length) parts.push(`kinds=${f.kinds.join(",")}`);
  if (f.from) add("from", f.from);
  if (f.to) add("to", f.to);
  if (f.page !== 1) add("page", String(f.page));
  if (open?.entry) add("entry", open.entry);
  if (open?.refund) add("refund", open.refund);
  return parts.join("&");
}
