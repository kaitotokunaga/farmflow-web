// 責務: buildTodoItems の押した先（href）が、遷移先の parse 関数で意図した絞り込みになることの確認。rules は他の機能を import できないので server に置く
import { describe, expect, it } from "vitest";

import { ALL_PERIOD, type Query } from "@/core/list-query";
import type { DateOnly } from "@/core/primitives";
import { parseInventoryQuery } from "@/features/inventory";
import { parseListFilter } from "@/features/purchases";
import { parseSalesListFilter } from "@/features/sales";
import { parseClosingQuery, parseSettleQuery, parseSettlementListFilter } from "@/features/settlements";

import { buildTodoItems, type TodoInput } from "../rules/todo";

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
const item = (input: TodoInput, key: string) => buildTodoItems(input, today).find((i) => i.key === key);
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
  unshippedSales: 7,
  stock: { negative: 1, low: 2, over: 3 },
  unapplied: { deposit: { count: 1, total: 100 }, prepaid: { count: 2, total: 200 } },
};

describe("buildTodoItems の href", () => {
  it("href は遷移先の parse 関数で意図した絞り込みになる", () => {
    const closing = parseClosingQuery(query(item(full, "pending-payable")!.href), today);
    expect(closing).toEqual({ side: "payable", from: ALL_PERIOD.from, to: today });
    expect(item(full, "pending-receivable")!.href).toBe(`/closing?side=receivable&from=2000-01-01&to=${today}`);

    expect(item(full, "board-receivable")!.href).toBe("/settle");
    const overdue = item(full, `overdue-${P3}`)!.href;
    expect(overdue).toBe(`/settle?partner=${P3}`);
    expect(parseSettleQuery(query(overdue))).toEqual({ partnerId: P3 });

    const ns = parseSettlementListFilter(query(item(full, "unit-needs-settlement-receivable")!.href), today);
    expect(ns).toMatchObject({ from: "2000-01-01", to: "2099-12-31", status: "needs_settlement" });
    expect(item(full, "unit-needs-settlement-receivable")!.href.startsWith("/invoices?")).toBe(true);
    expect(item(full, "unit-needs-settlement-payable")!.href.startsWith("/payments?")).toBe(true);
    expect(parseSettlementListFilter(query(item(full, "unit-undelivered-payable")!.href), today).status).toBe(
      "undelivered",
    );
    expect(parseSettlementListFilter(query(item(full, "unit-needs-redelivery-receivable")!.href), today).status).toBe(
      "needs_redelivery",
    );

    const weight = item(full, `purchase-weight-${C1}`)!.href;
    expect(weight.startsWith(`/purchases/${C1}?`)).toBe(true);
    expect(parseListFilter(query(weight), today)).toMatchObject({
      view: "documents",
      weight: "unconfirmed",
      unpriced: false,
      from: "2000-01-01",
      to: "2099-12-31",
    });
    const unpriced = item(full, `purchase-unpriced-${C1}`)!.href;
    expect(parseListFilter(query(unpriced), today)).toMatchObject({ view: "documents", unpriced: true, weight: null });

    expect(parseSalesListFilter(query(item(full, "sales-unshipped")!.href), today)).toMatchObject({
      view: "documents",
      shipping: "pending",
      from: "2000-01-01",
      to: "2099-12-31",
    });

    for (const [k, s] of [
      ["negative", "negative"],
      ["low", "low"],
      ["over", "over"],
    ] as const) {
      const href = item(full, `stock-${k}`)!.href;
      expect(href).toBe(`/inventory?status=${s}`);
      expect(parseInventoryQuery(query(href)).filter.status).toBe(s);
    }
    expect(item(full, "unapplied-deposit")!.href).toBe("/partners");
  });
});
