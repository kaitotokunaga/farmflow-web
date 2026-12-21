import { describe, expect, it } from "vitest";
import type { DateOnly } from "@/core/primitives";
import { defaultListFilter, isFiltered, parseListFilter, toListQuery } from "./purchase-list";

const TODAY = "2026-12-07" as DateOnly;

describe("条件", () => {
  it("既定と不正値", () => {
    expect(parseListFilter({}, TODAY)).toEqual(defaultListFilter(TODAY));
    expect(defaultListFilter(TODAY)).toMatchObject({
      view: "lines",
      from: "2026-12-01",
      to: "2026-12-31",
      page: 1,
      unpriced: false,
      q: "",
    });
    expect(
      parseListFilter(
        { from: "2026-13-01", to: "x", partner: "abc", weight: "?", settled: "?", page: "0", view: "?" },
        TODAY,
      ),
    ).toEqual(defaultListFilter(TODAY));
  });
  it("開始 > 終了は入れ替え、q は最初の値を trim して 100 文字まで", () => {
    expect(parseListFilter({ from: "2026-11-30", to: "2026-11-01" }, TODAY)).toMatchObject({
      from: "2026-11-01",
      to: "2026-11-30",
    });
    expect(parseListFilter({ q: ["a", "b"] }, TODAY).q).toBe("a");
    expect(parseListFilter({ q: "  x  " }, TODAY).q).toBe("x");
    expect(parseListFilter({ q: "a".repeat(150) }, TODAY).q).toHaveLength(100);
  });
  it("片方だけ有効で逆転しても、無い側の既定（今月）と入れ替える（WinUI どおり。F-054）", () => {
    expect(parseListFilter({ from: "2027-02-10" }, TODAY)).toMatchObject({ from: "2026-12-31", to: "2027-02-10" });
    expect(parseListFilter({ to: "2026-10-05", from: "x" }, TODAY)).toMatchObject({
      from: "2026-10-05",
      to: "2026-12-01",
    });
    // 台帳の例: 開始は既定（月初）のまま、終了を前の月へ
    expect(parseListFilter({ to: "2093-02-15" }, "2093-03-20" as DateOnly)).toMatchObject({
      from: "2093-02-15",
      to: "2093-03-01",
    });
  });
  it("toListQuery は往復する", () => {
    expect(toListQuery(defaultListFilter(TODAY), TODAY)).toBe("");
    const f = {
      ...defaultListFilter(TODAY),
      view: "documents",
      partnerId: "11111111-1111-4111-8111-111111111111",
      weight: "unconfirmed",
      settled: "unsettled",
      unpriced: true,
      q: "P-2026",
      page: 2,
    } as const;
    expect(parseListFilter(Object.fromEntries(new URLSearchParams(toListQuery(f, TODAY))), TODAY)).toEqual(f);
  });
  it("isFiltered", () => {
    expect(isFiltered({ ...defaultListFilter(TODAY), view: "documents", page: 3 }, TODAY)).toBe(false);
    expect(isFiltered({ ...defaultListFilter(TODAY), q: "x" }, TODAY)).toBe(true);
  });
});
