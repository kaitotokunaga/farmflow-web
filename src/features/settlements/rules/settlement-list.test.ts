import { describe, expect, it } from "vitest";

import type { DateOnly } from "@/core/primitives";

import { parseSettlementListFilter, STATUS_OPTIONS, summaryTrend, toSettlementListQuery } from "./settlement-list";

const TODAY = "2093-03-20" as DateOnly;
const ID = "11111111-1111-4111-8111-111111111111";

describe("parseSettlementListFilter", () => {
  it("空は当月・status null・page 1", () => {
    expect(parseSettlementListFilter({}, TODAY)).toEqual({
      from: "2093-03-01",
      to: "2093-03-31",
      partnerId: null,
      status: null,
      q: "",
      page: 1,
    });
  });
  it("status を読める。知らない値は null", () => {
    expect(parseSettlementListFilter({ status: "open" }, TODAY).status).toBe("open");
    expect(parseSettlementListFilter({ status: "needs_redelivery" }, TODAY).status).toBe("needs_redelivery");
    expect(parseSettlementListFilter({ status: "x" }, TODAY).status).toBeNull();
    expect(parseSettlementListFilter({ partner: "abc" }, TODAY).partnerId).toBeNull();
  });
});

describe("toSettlementListQuery", () => {
  it("既定は空", () => expect(toSettlementListQuery(parseSettlementListFilter({}, TODAY), TODAY)).toBe(""));
  it("全項目が往復する", () => {
    const filter = parseSettlementListFilter(
      { from: "2093-02-01", to: "2093-02-28", partner: ID, status: "paid", q: "りんご", page: "2" },
      TODAY,
    );
    const qs = toSettlementListQuery(filter, TODAY);
    expect(parseSettlementListFilter(Object.fromEntries(new URLSearchParams(qs)), TODAY)).toEqual(filter);
    expect(filter.partnerId).toBe(ID);
  });
});

describe("STATUS_OPTIONS", () => {
  it("WinUI の決済ステータスの選択肢と同じ並び", () => {
    expect(STATUS_OPTIONS.map((o) => o.label)).toEqual([
      "すべて",
      "未決済",
      "決済済み",
      "要精算",
      "未交付",
      "交付済",
      "再交付必要",
    ]);
    expect(STATUS_OPTIONS[0].value).toBeNull();
  });
});

describe("summaryTrend", () => {
  it("差の絶対値。件数は `N 件`、金額は `N0 円`", () => {
    expect(summaryTrend(2, "count")).toEqual({ text: "2 件", direction: "up" });
    expect(summaryTrend(-12345, "amount")).toEqual({ text: "12,345 円", direction: "down" });
    expect(summaryTrend(0, "amount")).toEqual({ text: "0 円", direction: "flat" });
  });
});
