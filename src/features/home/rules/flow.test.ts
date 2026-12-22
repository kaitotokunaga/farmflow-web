import { describe, expect, it } from "vitest";

import { buildFlow, flowTicks, formatFlowAmount } from "./flow";

type Row = Parameters<typeof buildFlow>[0][number];
const p = (bizDate: string, ex: number, inc = 0): Row => ({
  bizDate,
  stream: "purchase",
  amountTaxExcluded: ex,
  amountTaxIncluded: inc,
});
const s = (bizDate: string, ex: number, inc = 0): Row => ({ ...p(bizDate, ex, inc), stream: "sales" });

describe("buildFlow", () => {
  it("月初からの累計を積み上げ、取引の無い日は前の日の値。外税と内税は分けて持つ", () => {
    const f = buildFlow([p("2026-12-01", 100, 10), p("2026-12-03", 200), p("2026-12-03", 0, 5)], "2026-12-04");
    expect(f.purchase.points.slice(0, 5)).toEqual([
      { day: 1, current: 110, previous: 0, ex: 100, inc: 10 },
      { day: 2, current: 110, previous: 0, ex: 100, inc: 10 },
      { day: 3, current: 315, previous: 0, ex: 300, inc: 15 },
      { day: 4, current: 315, previous: 0, ex: 300, inc: 15 },
      { day: 5, current: null, previous: 0, ex: 300, inc: 15 },
    ]);
    expect(f.purchase.total).toBe(315);
    expect(f.purchase.hasCurrent).toBe(true);
    expect(f.month).toBe(12);
    expect(f.day).toBe(4);
  });

  it("今日より後の日付と、先月より前の伝票は数えない", () => {
    const f = buildFlow([p("2026-12-10", 100), p("2026-12-11", 999), p("2026-10-31", 999)], "2026-12-10");
    expect(f.purchase.total).toBe(100);
    expect(f.purchase.points.every((x) => x.previous === 0 || x.previous === null)).toBe(true);
    expect(f.purchase.points[10].current).toBeNull();
  });

  it("仕入と販売を分ける", () => {
    const f = buildFlow([p("2026-12-01", 100), s("2026-12-01", 30)], "2026-12-01");
    expect(f.purchase.total).toBe(100);
    expect(f.sales.total).toBe(30);
  });

  it("今月 31 日・先月 30 日: 横軸は 31 日まで、先月の 31 日は null。先月の同じ日までは先月の月末の値", () => {
    const f = buildFlow([p("2026-11-30", 500), p("2026-11-01", 100), p("2026-12-31", 7)], "2026-12-31");
    expect(f.purchase.points).toHaveLength(31);
    expect(f.purchase.points[29]).toMatchObject({ day: 30, previous: 600 });
    expect(f.purchase.points[30]).toMatchObject({ day: 31, current: 7, previous: null });
    expect(f.purchase.previousSameDay).toBe(600);
  });

  it("今月 30 日・先月 31 日: 横軸は 31 日まで、今月の 31 日は null", () => {
    const f = buildFlow([p("2026-10-31", 50), p("2026-11-30", 1)], "2026-11-30");
    expect(f.purchase.points).toHaveLength(31);
    expect(f.purchase.points[30]).toMatchObject({ day: 31, current: null, previous: 50 });
    expect(f.purchase.previousSameDay).toBe(0);
  });

  it("3 月と 2 月（うるう年でない）: 先月は 28 日まで", () => {
    const f = buildFlow([p("2027-02-28", 9), p("2027-03-01", 1)], "2027-03-29");
    expect(f.purchase.points[27]).toMatchObject({ day: 28, previous: 9 });
    expect(f.purchase.points[28]).toMatchObject({ day: 29, current: 1, previous: null });
    expect(f.purchase.previousSameDay).toBe(9);
  });

  it("1 月の先月は前の年の 12 月", () => {
    const f = buildFlow([p("2026-12-15", 40), p("2027-01-01", 3)], "2027-01-01");
    expect(f.purchase.previousSameDay).toBe(0);
    expect(f.purchase.points[30].previous).toBe(40);
  });

  it("今日が 1 日: 今月は点 1 つ、先月の線は月末まで", () => {
    const f = buildFlow([p("2026-11-20", 80), p("2026-12-01", 5)], "2026-12-01");
    expect(f.purchase.points.filter((x) => x.current !== null)).toEqual([
      { day: 1, current: 5, previous: 0, ex: 5, inc: 0 },
    ]);
    expect(f.purchase.points[29].previous).toBe(80);
    expect(f.purchase.previousSameDay).toBe(0);
  });

  it("今月の取引なし: 先月にあっても hasCurrent は false。金額 0 の伝票だけでも false", () => {
    const f = buildFlow([p("2026-11-20", 80), p("2026-12-02", 0, 0)], "2026-12-10");
    expect(f.purchase.hasCurrent).toBe(false);
    expect(f.sales.hasCurrent).toBe(false);
    expect(f.yMax).toBe(0);
  });

  it("yMax は取引のある図の、今月と先月の累計の大きい方（2 つの図で共通）", () => {
    // 仕入: 今月 100・先月 1000、販売: 今月 300・先月 200
    const f = buildFlow(
      [p("2026-12-01", 100), p("2026-11-30", 1000), s("2026-12-02", 300), s("2026-11-02", 200)],
      "2026-12-10",
    );
    expect(f.yMax).toBe(1000);
  });

  it("yMax は片方だけ取引があるときはその図の最大（取引の無い図の先月は数えない）", () => {
    const f = buildFlow([s("2026-12-01", 300), p("2026-11-30", 1000)], "2026-12-10");
    expect(f.yMax).toBe(300);
  });
});

describe("formatFlowAmount", () => {
  it("1 万円以上は万円に丸め、未満は円", () => {
    expect(formatFlowAmount(3120000)).toBe("312 万円");
    expect(formatFlowAmount(8500)).toBe("8,500 円");
    expect(formatFlowAmount(10000)).toBe("1 万円");
    expect(formatFlowAmount(9999)).toBe("9,999 円");
    expect(formatFlowAmount(123456789)).toBe("12,346 万円");
    expect(formatFlowAmount(0)).toBe("0 円");
  });

  it("負（返品だけの月）も万円か円かは絶対値で分け、正と同じ書式に - を付ける", () => {
    expect(formatFlowAmount(-50000)).toBe("-5 万円");
    expect(formatFlowAmount(-25000)).toBe("-3 万円");
    expect(formatFlowAmount(-8500)).toBe("-8,500 円");
  });
});

describe("flowTicks", () => {
  it("0 から、1・2・5 の刻みで最大を覆う目盛り（2〜3 本の間）", () => {
    expect(flowTicks(3120000)).toEqual([0, 2000000, 4000000]);
    expect(flowTicks(1000)).toEqual([0, 500, 1000]);
    expect(flowTicks(2680000)).toEqual([0, 2000000, 4000000]);
    expect(flowTicks(1500000)).toEqual([0, 1000000, 2000000]);
    expect(flowTicks(7)).toEqual([0, 5, 10]);
  });

  it("下端が 0（負が無い）なら今と同じ", () => {
    expect(flowTicks(3120000, 0)).toEqual([0, 2000000, 4000000]);
    expect(flowTicks(0, 0)).toEqual([0]);
  });

  it("最小が負なら負の側にも広げ、0 を含む（刻みは上端と下端の幅で 1・2・5）", () => {
    expect(flowTicks(300000, -50000)).toEqual([-200000, 0, 200000, 400000]);
  });

  it("全部 0 以下なら上端は 0、下端が負", () => {
    expect(flowTicks(0, -50000)).toEqual([-50000, 0]);
    expect(flowTicks(0, -8500)).toEqual([-10000, -5000, 0]);
  });
});

describe("buildFlow の yMin", () => {
  it("負が無ければ 0", () => {
    expect(buildFlow([p("2026-12-01", 100)], "2026-12-10").yMin).toBe(0);
  });

  it("取引のある図の、今月と先月の累計の最小（返品だけの月は負）", () => {
    const f = buildFlow([s("2026-12-01", -500), p("2026-12-02", 100), p("2026-11-03", -900)], "2026-12-10");
    expect(f.yMin).toBe(-900);
    expect(f.yMax).toBe(100);
  });

  it("取引の無い図の先月は数えない", () => {
    expect(buildFlow([s("2026-12-01", 300), p("2026-11-30", -1000)], "2026-12-10").yMin).toBe(0);
  });
});
