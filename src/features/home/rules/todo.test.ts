import { describe, expect, it } from "vitest";

import type { DateOnly } from "@/core/primitives";

import { buildTodoItems, HOME_COPY, OVERDUE_ROWS, type TodoInput } from "./todo";

const today = "2026-12-17" as DateOnly;
const d = (s: string) => s as DateOnly;
const P3 = "00000000-0000-0000-0000-000000000003";
const C1 = "00000000-0000-0000-0000-0000000000c1";

const zero: TodoInput = {
  pending: { receivable: [], payable: [] },
  board: [],
  unitStatus: {
    receivable: { needsSettlement: 0, undelivered: 0, needsRedelivery: 0 },
    payable: { needsSettlement: 0, undelivered: 0, needsRedelivery: 0 },
  },
  purchases: [],
  purchaseDrafts: 0,
  orders: { open: 0, shortage: 0 },
  unshippedSales: 0,
  stock: { negative: 0, low: 0, over: 0 },
  unapplied: { deposit: { count: 0, total: 0 }, prepaid: { count: 0, total: 0 } },
};
const board = (partnerId: string, partnerName: string, oldest: string | null, receivable = 0, payable = 0) => ({
  partnerId,
  partnerName,
  receivable,
  payable,
  oldestIssueDate: oldest === null ? null : d(oldest),
});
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
  purchaseDrafts: 2,
  orders: { open: 3, shortage: 2 },
  unshippedSales: 7,
  stock: { negative: 1, low: 2, over: 3 },
  unapplied: { deposit: { count: 1, total: 100 }, prepaid: { count: 2, total: 200 } },
};

describe("buildTodoItems", () => {
  it("全部 0 なら空", () => {
    expect(buildTodoItems(zero, today)).toEqual([]);
    expect(HOME_COPY).toMatchObject({ heading: "やること", empty: "やることはありません。" });
  });

  it("今月の流れの見出しと、取引の無い図の文言", () => {
    expect(HOME_COPY.flowHeading).toBe("今月の流れ");
    expect(HOME_COPY.flowEmpty("仕入")).toBe("今月の仕入はまだありません。");
  });

  it("全部あるときは設計 §4 の順", () => {
    expect(buildTodoItems(full, today).map((i) => i.title)).toEqual([
      "請求の締め待ち",
      "支払の締め待ち",
      "入金待ちの請求",
      "出金待ちの支払",
      "長く未決済: 甲",
      "要精算の請求",
      "要精算の支払",
      "清算重量未確定の仕入（米）",
      "単価未入力の仕入（米）",
      "仕入の下書き",
      "受注",
      "未出荷の販売",
      "在庫が不足している品目",
      "在庫が少ない品目",
      "在庫が多すぎる品目",
      "未交付の請求",
      "未交付の支払",
      "再交付が必要な請求",
      "再交付が必要な支払",
      "未充当の入金",
      "未充当の出金",
    ]);
    const keys = buildTodoItems(full, today).map((i) => i.key);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("締め待ち: 同じ取引先は 1 件・金額は足す・外税と内税は別行・未確定は note", () => {
    const input: TodoInput = {
      ...zero,
      pending: {
        receivable: [
          { partnerId: "p1", taxExcluded: 1000, taxIncluded: 0, unconfirmedCount: 1 },
          { partnerId: "p1", taxExcluded: 500, taxIncluded: 300, unconfirmedCount: 2 },
          { partnerId: "p2", taxExcluded: 100, taxIncluded: 0, unconfirmedCount: 0 },
        ],
        payable: [],
      },
    };
    const r = item(input, "pending-receivable")!;
    expect(r.count).toBe(2);
    expect(r.amountLines).toEqual(["外税 1,600 円", "内税 300 円"]);
    expect(r.note).toBe("（清算重量未確定あり）");
    // 区分の混ざった 1 伝票は区分ごとの 2 行に 1 ずつ出る。件数を足さず「あり」だけ
    const mixed = item(
      {
        ...zero,
        pending: {
          receivable: [],
          payable: [
            { partnerId: "p", taxExcluded: 100, taxIncluded: 0, unconfirmedCount: 1 },
            { partnerId: "p", taxExcluded: 0, taxIncluded: 200, unconfirmedCount: 1 },
          ],
        },
      },
      "pending-payable",
    )!;
    expect(mixed).toMatchObject({ count: 1, note: "（清算重量未確定あり）" });
    expect(
      item(
        {
          ...zero,
          pending: {
            receivable: [],
            payable: [{ partnerId: "p", taxExcluded: 1, taxIncluded: 0, unconfirmedCount: 0 }],
          },
        },
        "pending-payable",
      )!.note,
    ).toBeNull();
  });

  it("入金待ち・出金待ちは正の取引先の数と合計", () => {
    const input = {
      ...zero,
      board: [board("a", "A", null, 100, 0), board("b", "B", null, 250, 70), board("c", "C", null, 0, 0)],
    };
    expect(item(input, "board-receivable")).toMatchObject({ count: 2, amountLines: ["350 円"] });
    expect(item(input, "board-payable")).toMatchObject({ count: 1, amountLines: ["70 円"] });
  });

  it("60 日の境目", () => {
    const at = (oldest: string | null) => item({ ...zero, board: [board("a", "A", oldest, 10)] }, "overdue-a");
    expect(at("2026-10-18")).toMatchObject({ count: 1, note: "最古 2026/10/18", amountLines: ["受け取る 10 円"] });
    expect(at("2026-10-19")).toBeUndefined();
    expect(at(null)).toBeUndefined();
  });

  it("長く未決済は古い順（同じ日は名前順）で 5 行、残りは「ほか n 件」", () => {
    const input = {
      ...zero,
      board: [
        board("p7", "G", "2026-01-07", 0, 5),
        board("p1", "B", "2026-01-01", 1, 2),
        board("p2", "A", "2026-01-01", 1),
        board(P3, "C", "2026-01-02", 1),
        board("p4", "D", "2026-01-03", 1),
        board("p5", "E", "2026-01-04", 1),
        board("p6", "F", "2026-01-05", 1),
      ],
    };
    const rows = buildTodoItems(input, today).filter((i) => i.key.startsWith("overdue"));
    expect(rows.map((r) => r.title)).toEqual([
      "長く未決済: A",
      "長く未決済: B",
      "長く未決済: C",
      "長く未決済: D",
      "長く未決済: E",
      "長く未決済: ほか 2 件",
    ]);
    expect(OVERDUE_ROWS).toBe(5);
    expect(rows[1]!.amountLines).toEqual(["受け取る 1 円", "払う 2 円"]);
    expect(rows[5]).toMatchObject({ count: 2, amountLines: [], note: null, href: "/settle" });
  });

  it("0 の行は出さない（在庫・仕入の区分）", () => {
    const input = {
      ...zero,
      stock: { negative: 0, low: 2, over: 0 },
      purchases: [{ categoryId: "c", categoryName: "米", unconfirmedWeight: 0, unpriced: 1 }],
    };
    expect(buildTodoItems(input, today).map((i) => i.key)).toEqual(["purchase-unpriced-c", "stock-low"]);
  });

  it("受注: 件数と不足の note・0 なら出さない", () => {
    expect(item(full, "orders")).toEqual({
      key: "orders",
      title: "受注",
      count: 3,
      amountLines: [],
      note: "不足 2 件",
      href: "/orders",
    });
    expect(item({ ...zero, orders: { open: 3, shortage: 0 } }, "orders")).toMatchObject({ count: 3, note: null });
    expect(item({ ...zero, orders: { open: 0, shortage: 0 } }, "orders")).toBeUndefined();
  });

  it("仕入の下書き: 件数・0 なら出さない", () => {
    expect(item(full, "purchase-drafts")).toEqual({
      key: "purchase-drafts",
      title: "仕入の下書き",
      count: 2,
      amountLines: [],
      note: null,
      href: "/purchases/drafts",
    });
    expect(item(zero, "purchase-drafts")).toBeUndefined();
  });

  it("未充当は件数と合計", () => {
    expect(item(full, "unapplied-deposit")).toMatchObject({ count: 1, amountLines: ["100 円"] });
    expect(item(full, "unapplied-prepaid")).toMatchObject({ count: 2, amountLines: ["200 円"] });
  });

  it("未充当の合計は遷移先のカードの値のまま（負の残高の取引先を含む和）。件数 0 なら出さない", () => {
    const at = (count: number, total: number) =>
      item({ ...zero, unapplied: { ...zero.unapplied, deposit: { count, total } } }, "unapplied-deposit");
    expect(at(1, 200)).toMatchObject({ count: 1, amountLines: ["200 円"] });
    expect(at(0, -300)).toBeUndefined();
  });
});
