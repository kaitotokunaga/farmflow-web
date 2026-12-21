// 責務: ホーム（やること）の行を、読み取りの結果（数字の束）から作る。0 の行を落とす・並び・文言・押した先の URL・60 日の線引き。純粋関数（今日は引数）
import { addDays, formatDateSlash } from "@/core/date-only";
import { formatYen } from "@/core/decimal";
import { totalLines } from "@/core/document-amounts";
import { ALL_PERIOD } from "@/core/list-query";
import type { DateOnly } from "@/core/primitives";

export type TodoItem = {
  key: string;
  title: string;
  count: number;
  amountLines: string[];
  note: string | null;
  href: string;
};

type Side = "receivable" | "payable";
type Pending = { partnerId: string; taxExcluded: number; taxIncluded: number; unconfirmedCount: number };

export type TodoInput = {
  pending: Record<Side, Pending[]>;
  board: {
    partnerId: string;
    partnerName: string;
    receivable: number;
    payable: number;
    oldestIssueDate: DateOnly | null;
  }[];
  unitStatus: Record<Side, { needsSettlement: number; undelivered: number; needsRedelivery: number }>;
  purchases: { categoryId: string; categoryName: string; unconfirmedWeight: number; unpriced: number }[];
  purchaseDrafts: number;
  /** open は開いている受注の数、shortage は不足の表で不足がある行の数 */
  orders: { open: number; shortage: number };
  unshippedSales: number;
  stock: { negative: number; low: number; over: number };
  unapplied: { deposit: { count: number; total: number }; prepaid: { count: number; total: number } };
};

export const OVERDUE_DAYS = 60;
export const OVERDUE_ROWS = 5;
export const HOME_COPY = {
  heading: "やること",
  empty: "やることはありません。",
  flowHeading: "今月の流れ",
  flowEmpty: (label: string) => `今月の${label}はまだありません。`,
} as const;

const SIDE_LABEL: Record<Side, string> = { receivable: "請求", payable: "支払" };
const SIDES: Side[] = ["receivable", "payable"];
const LIST_PATH: Record<Side, string> = { receivable: "/invoices", payable: "/payments" };

const url = (path: string, params: Record<string, string>) => {
  const q = new URLSearchParams(params).toString();
  return q ? `${path}?${q}` : path;
};
const allPeriod = { from: ALL_PERIOD.from, to: ALL_PERIOD.to };

export function buildTodoItems(input: TodoInput, today: DateOnly): TodoItem[] {
  const items: TodoItem[] = [];
  const add = (i: Omit<TodoItem, "amountLines" | "note"> & Partial<Pick<TodoItem, "amountLines" | "note">>) => {
    if (i.count > 0) items.push({ amountLines: [], note: null, ...i });
  };

  // 1・2 締め待ち（取引先の数。区分が違っても 1）
  for (const side of SIDES) {
    const rows = input.pending[side];
    const sum = (f: (r: Pending) => number) => rows.reduce((a, r) => a + f(r), 0);
    add({
      key: `pending-${side}`,
      title: `${SIDE_LABEL[side]}の締め待ち`,
      count: new Set(rows.map((r) => r.partnerId)).size,
      amountLines: totalLines({
        taxExcluded: sum((r) => r.taxExcluded),
        taxIncluded: sum((r) => r.taxIncluded),
        unconfirmed: false,
      }),
      // 区分の混ざった 1 伝票は区分ごとの行に重ねて数えられるので、件数でなく有無だけ出す
      note: rows.some((r) => r.unconfirmedCount > 0) ? "（清算重量未確定あり）" : null,
      href: url("/closing", { side, from: ALL_PERIOD.from, to: today }),
    });
  }

  // 3・4 入金待ち／出金待ち
  const owed = (side: Side) => input.board.filter((b) => b[side] > 0);
  const total = (side: Side) => owed(side).reduce((a, b) => a + b[side], 0);
  add({
    key: "board-receivable",
    title: "入金待ちの請求",
    count: owed("receivable").length,
    amountLines: [formatYen(total("receivable"))],
    href: "/settle",
  });
  add({
    key: "board-payable",
    title: "出金待ちの支払",
    count: owed("payable").length,
    amountLines: [formatYen(total("payable"))],
    href: "/settle",
  });

  // 5 長く未決済（古い順・同じ日は名前順）
  const limit = addDays(today, -OVERDUE_DAYS);
  const overdue = input.board
    .filter(
      (b): b is typeof b & { oldestIssueDate: DateOnly } => b.oldestIssueDate !== null && b.oldestIssueDate <= limit,
    )
    .sort((a, b) =>
      a.oldestIssueDate < b.oldestIssueDate
        ? -1
        : a.oldestIssueDate > b.oldestIssueDate
          ? 1
          : a.partnerName < b.partnerName
            ? -1
            : a.partnerName > b.partnerName
              ? 1
              : 0,
    );
  for (const b of overdue.slice(0, OVERDUE_ROWS)) {
    add({
      key: `overdue-${b.partnerId}`,
      title: `長く未決済: ${b.partnerName}`,
      count: 1,
      amountLines: [
        ...(b.receivable > 0 ? [`受け取る ${formatYen(b.receivable)}`] : []),
        ...(b.payable > 0 ? [`払う ${formatYen(b.payable)}`] : []),
      ],
      note: `最古 ${formatDateSlash(b.oldestIssueDate)}`,
      href: url("/settle", { partner: b.partnerId }),
    });
  }
  add({
    key: "overdue-rest",
    title: `長く未決済: ほか ${overdue.length - OVERDUE_ROWS} 件`,
    count: overdue.length - OVERDUE_ROWS,
    href: "/settle",
  });

  // 6 要精算
  const unit = (key: string, status: string, label: string, side: Side, count: number) =>
    add({
      key: `unit-${key}-${side}`,
      title: `${label}${SIDE_LABEL[side]}`,
      count,
      href: url(LIST_PATH[side], { status, ...allPeriod }),
    });
  for (const side of SIDES)
    unit("needs-settlement", "needs_settlement", "要精算の", side, input.unitStatus[side].needsSettlement);

  // 7・8 仕入（区分は入力の順）
  const purchaseHref = (categoryId: string, extra: Record<string, string>) =>
    url(`/purchases/${categoryId}`, { view: "documents", ...extra, ...allPeriod });
  for (const c of input.purchases)
    add({
      key: `purchase-weight-${c.categoryId}`,
      title: `清算重量未確定の仕入（${c.categoryName}）`,
      count: c.unconfirmedWeight,
      href: purchaseHref(c.categoryId, { weight: "unconfirmed" }),
    });
  for (const c of input.purchases)
    add({
      key: `purchase-unpriced-${c.categoryId}`,
      title: `単価未入力の仕入（${c.categoryName}）`,
      count: c.unpriced,
      href: purchaseHref(c.categoryId, { unpriced: "1" }),
    });
  add({ key: "purchase-drafts", title: "仕入の下書き", count: input.purchaseDrafts, href: "/purchases/drafts" });

  // 受注（販売の前）
  add({
    key: "orders",
    title: "受注",
    count: input.orders.open,
    note: input.orders.shortage > 0 ? `不足 ${input.orders.shortage} 件` : null,
    href: "/orders",
  });

  // 9 販売
  add({
    key: "sales-unshipped",
    title: "未出荷の販売",
    count: input.unshippedSales,
    href: url("/sales", { view: "documents", shipping: "pending", ...allPeriod }),
  });

  // 10 在庫（不足 → 少ない → 多すぎる）
  for (const [key, title] of [
    ["negative", "在庫が不足している品目"],
    ["low", "在庫が少ない品目"],
    ["over", "在庫が多すぎる品目"],
  ] as const)
    add({ key: `stock-${key}`, title, count: input.stock[key], href: url("/inventory", { status: key }) });

  // 11 交付
  for (const [key, status, label] of [
    ["undelivered", "undelivered", "未交付の"],
    ["needs-redelivery", "needs_redelivery", "再交付が必要な"],
  ] as const)
    for (const side of SIDES)
      unit(key, status, label, side, input.unitStatus[side][key === "undelivered" ? "undelivered" : "needsRedelivery"]);

  // 12 未充当（件数は残高が正の取引先、合計は押した先のカードと同じ全取引先の和）
  add({
    key: "unapplied-deposit",
    title: "未充当の入金",
    count: input.unapplied.deposit.count,
    amountLines: [formatYen(input.unapplied.deposit.total)],
    href: "/partners",
  });
  add({
    key: "unapplied-prepaid",
    title: "未充当の出金",
    count: input.unapplied.prepaid.count,
    amountLines: [formatYen(input.unapplied.prepaid.total)],
    href: "/partners",
  });

  return items;
}
