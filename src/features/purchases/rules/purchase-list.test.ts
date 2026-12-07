import { describe, expect, it } from "vitest";
import { Decimal } from "@/core/decimal";
import type { DateOnly } from "@/core/primitives";
import {
  defaultListFilter,
  isFiltered,
  itemSpecLabel,
  lineCaption,
  parseListFilter,
  partnerDetail,
  periodPreset,
  summaryText,
  toListQuery,
  unitPriceLabel,
} from "./purchase-list";

const d = Decimal.parse;
const TODAY = "2026-12-07" as DateOnly;
const std = {
  pricingMode: "standard",
  unitName: "kg",
  grossQuantity: null,
  quantity: d("10"),
  auxiliaries: [],
} as const;
const weight = {
  pricingMode: "weight_settlement",
  unitName: "kg",
  grossQuantity: d("40"),
  quantity: d("38"),
  auxiliaries: [],
} as const;
const aux = (name: string, q: string, unitName: string) => ({ name, unitName, quantity: d(q) });

describe("lineCaption", () => {
  it("標準は数量と単位、小数は最大 3 桁", () => {
    expect(lineCaption(std)).toBe("10kg");
    expect(lineCaption({ ...std, quantity: d("10.5") })).toBe("10.5kg");
    expect(lineCaption({ ...std, quantity: d("1.23456") })).toBe("1.235kg");
  });
  it("付帯は 0 を除いて付ける", () => {
    expect(
      lineCaption({ ...std, auxiliaries: [aux("パレット", "12", "枚"), aux("箱", "80", "個"), aux("空", "0", "個")] }),
    ).toBe("10kg（パレット 12枚、箱 80個）");
  });
  it("重量清算は総重量と清算重量、未確定", () => {
    expect(lineCaption({ ...weight, auxiliaries: [aux("パレット", "12", "枚")] })).toBe(
      "総重量 40kg／清算重量 38kg（パレット 12枚）",
    );
    expect(lineCaption({ ...weight, quantity: null })).toBe("総重量 40kg／清算重量 未確定");
  });
});

describe("表示の文", () => {
  it("品目・仕入先・単価", () => {
    expect(itemSpecLabel("紅はるか", "2L")).toBe("紅はるか：2L");
    expect(itemSpecLabel("紅はるか", null)).toBe("紅はるか");
    expect(partnerDetail({ phone: "090", postalCode: null, address: "東京" })).toBe("090 / 東京");
    expect(partnerDetail({ phone: null, postalCode: null, address: null })).toBe("");
    expect(partnerDetail({ phone: "  ", postalCode: "060", address: "" })).toBe("060");
    expect(unitPriceLabel(d("0"))).toBe("単価未入力");
    expect(unitPriceLabel(d("120.50"))).toBe("120.5 円");
  });
  it("summaryText", () => {
    expect(summaryText({ count: 2, taxExcluded: 1234, taxIncluded: 0, unconfirmedCount: 0 })).toBe(
      "2 件 / 外税 1,234 円",
    );
    expect(summaryText({ count: 1, taxExcluded: 0, taxIncluded: 5678, unconfirmedCount: 0 })).toBe(
      "1 件 / 内税 5,678 円",
    );
    expect(summaryText({ count: 3, taxExcluded: 1000, taxIncluded: 2000, unconfirmedCount: 1 })).toBe(
      "3 件 / 外税 1,000 円／内税 2,000 円（うち未確定 1 件）",
    );
    expect(summaryText({ count: 0, taxExcluded: 0, taxIncluded: 0, unconfirmedCount: 0 })).toBe("0 件 / 外税 0 円");
  });
});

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
  it("片方だけ有効で逆転するなら、無い側をその月の初め・終わりにする", () => {
    expect(parseListFilter({ from: "2027-02-10" }, TODAY)).toMatchObject({ from: "2027-02-10", to: "2027-02-28" });
    expect(parseListFilter({ to: "2026-10-05", from: "x" }, TODAY)).toMatchObject({
      from: "2026-10-01",
      to: "2026-10-05",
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
  it("periodPreset・isFiltered", () => {
    expect(periodPreset(TODAY, 2)).toEqual({ from: "2026-10-01", to: "2026-10-31" });
    expect(periodPreset("2026-03-15" as DateOnly, 1)).toEqual({ from: "2026-02-01", to: "2026-02-28" });
    expect(isFiltered({ ...defaultListFilter(TODAY), view: "documents", page: 3 }, TODAY)).toBe(false);
    expect(isFiltered({ ...defaultListFilter(TODAY), q: "x" }, TODAY)).toBe(true);
  });
});
