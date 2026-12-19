// 責務: buildTodoItems の押した先（href）を遷移先の parse 関数に通した結果が、readHomeTodos が読み取りに渡す絞り込み（HOME_FILTERS）と同じことの確認。rules は他の機能を import できないので server に置く
import { describe, expect, it } from "vitest";

import { type Query } from "@/core/list-query";
import type { DateOnly } from "@/core/primitives";
import { parseInventoryQuery } from "@/features/inventory";
import { parseListFilter } from "@/features/purchases";
import { parseSalesListFilter } from "@/features/sales";
import { parseClosingQuery, parseSettleQuery, parseSettlementListFilter } from "@/features/settlements";

import { buildTodoItems, type TodoInput } from "../rules/todo";
import { HOME_FILTERS } from "./todo-filters";

const today = "2026-12-17" as DateOnly;
const P3 = "00000000-0000-0000-0000-000000000003";
const C1 = "00000000-0000-0000-0000-0000000000c1";
const board = (partnerId: string, partnerName: string, oldest: string | null, receivable = 0, payable = 0) => ({
  partnerId,
  partnerName,
  receivable,
  payable,
  oldestIssueDate: oldest as DateOnly | null,
});
const query = (href: string): Query => Object.fromEntries(new URL(href, "http://x").searchParams);
const href = (key: string) => buildTodoItems(full, today).find((i) => i.key === key)!.href;
const full: TodoInput = {
  pending: {
    receivable: [{ partnerId: "p1", taxExcluded: 1000, taxIncluded: 0, unconfirmedCount: 0 }],
    payable: [{ partnerId: "p2", taxExcluded: 2000, taxIncluded: 0, unconfirmedCount: 0 }],
  },
  board: [board(P3, "甲", "2026-01-01", 500, 300)],
  unitStatus: {
    receivable: { needsSettlement: 1, undelivered: 2, needsRedelivery: 3 },
    payable: { needsSettlement: 4, undelivered: 5, needsRedelivery: 6 },
  },
  purchases: [{ categoryId: C1, categoryName: "米", unconfirmedWeight: 2, unpriced: 3 }],
  purchaseDrafts: 2,
  orders: { open: 3, shortage: 2 },
  unshippedSales: 7,
  stock: { negative: 1, low: 2, over: 3 },
  unapplied: { deposit: { count: 1, total: 100 }, prepaid: { count: 2, total: 200 } },
};

describe("buildTodoItems の href", () => {
  it("締め待ち: 遷移先の parse の結果が読み取りの絞り込みと同じ", () => {
    for (const side of ["receivable", "payable"] as const) {
      expect(href(`pending-${side}`).startsWith("/closing?")).toBe(true);
      expect(parseClosingQuery(query(href(`pending-${side}`)), today)).toEqual(HOME_FILTERS.closing(side, today));
    }
  });

  it("精算の表・長く未決済・未充当", () => {
    expect(href("board-receivable")).toBe("/settle");
    expect(href(`overdue-${P3}`)).toBe(`/settle?partner=${P3}`);
    expect(parseSettleQuery(query(href(`overdue-${P3}`)))).toEqual({ partnerId: P3 });
    expect(href("unapplied-deposit")).toBe("/partners");
  });

  it("請求／支払の状態: 遷移先の parse の結果が読み取りの絞り込みと同じ", () => {
    for (const [side, path] of [
      ["receivable", "/invoices?"],
      ["payable", "/payments?"],
    ] as const)
      for (const [key, status] of [
        ["needs-settlement", "needs_settlement"],
        ["undelivered", "undelivered"],
        ["needs-redelivery", "needs_redelivery"],
      ] as const) {
        const h = href(`unit-${key}-${side}`);
        expect(h.startsWith(path)).toBe(true);
        expect(parseSettlementListFilter(query(h), today)).toEqual(HOME_FILTERS.unit(status));
      }
  });

  it("仕入 2 種・販売: 遷移先の parse の結果が読み取りの絞り込みと同じ", () => {
    expect(href(`purchase-weight-${C1}`).startsWith(`/purchases/${C1}?`)).toBe(true);
    expect(parseListFilter(query(href(`purchase-weight-${C1}`)), today)).toEqual(HOME_FILTERS.purchaseWeight);
    expect(parseListFilter(query(href(`purchase-unpriced-${C1}`)), today)).toEqual(HOME_FILTERS.purchaseUnpriced);
    expect(href("sales-unshipped").startsWith("/sales?")).toBe(true);
    expect(parseSalesListFilter(query(href("sales-unshipped")), today)).toEqual(HOME_FILTERS.salesUnshipped);
  });

  it("在庫: 遷移先の parse の結果が読み取りの絞り込みと同じ", () => {
    for (const s of ["negative", "low", "over"] as const) {
      expect(href(`stock-${s}`).startsWith("/inventory?")).toBe(true);
      expect(parseInventoryQuery(query(href(`stock-${s}`))).filter).toEqual(HOME_FILTERS.stock(s));
    }
  });
});
