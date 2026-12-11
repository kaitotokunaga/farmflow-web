import { describe, expect, it } from "vitest";
import { Decimal } from "@/core/decimal";
import type { DateOnly } from "@/core/primitives";
import {
  SETTLED_LABEL,
  SHIPPING_LABEL,
  isSalesFiltered,
  parseSalesListFilter,
  salesLineCaption,
  supplierNames,
  surchargeCaption,
  documentDetailTitle,
  toSalesListQuery,
} from "./sales-list";

const d = Decimal.parse;
const TODAY = "2026-12-11" as DateOnly;
const ID = "11111111-1111-4111-8111-111111111111";

describe("parseSalesListFilter", () => {
  it("空は既定（当月・明細）", () => {
    expect(parseSalesListFilter({}, TODAY)).toEqual({
      view: "lines",
      from: "2026-12-01",
      to: "2026-12-31",
      customerId: null,
      shipping: null,
      settled: null,
      unpriced: false,
      q: "",
      page: 1,
    });
  });
  it("不正な値は null", () => {
    const f = parseSalesListFilter({ shipping: "x", customer: "abc", settled: "y" }, TODAY);
    expect([f.shipping, f.customerId, f.settled]).toEqual([null, null, null]);
  });
  it("from > to は入れ替える", () => {
    const f = parseSalesListFilter({ from: "2026-12-20", to: "2026-12-05" }, TODAY);
    expect([f.from, f.to]).toEqual(["2026-12-05", "2026-12-20"]);
  });
  it("q は前後を除いて 100 字まで", () => {
    expect(parseSalesListFilter({ q: `  ${"あ".repeat(150)}  ` }, TODAY).q).toBe("あ".repeat(100));
  });
  it("不正な page は 1", () => {
    for (const page of ["0", "-2", "abc", "1.5"]) expect(parseSalesListFilter({ page }, TODAY).page).toBe(1);
    expect(parseSalesListFilter({ page: "3" }, TODAY).page).toBe(3);
  });
});

describe("toSalesListQuery", () => {
  it("既定は空", () => expect(toSalesListQuery(parseSalesListFilter({}, TODAY), TODAY)).toBe(""));
  it("全項目が往復する", () => {
    const f = {
      view: "documents",
      from: "2026-11-01",
      to: "2026-11-30",
      customer: ID,
      shipping: "shipped",
      settled: "unsettled",
      unpriced: "1",
      q: "りんご",
      page: "2",
    } as const;
    const filter = parseSalesListFilter(f, TODAY);
    expect(filter.customerId).toBe(ID);
    const qs = toSalesListQuery(filter, TODAY);
    expect(parseSalesListFilter(Object.fromEntries(new URLSearchParams(qs)), TODAY)).toEqual(filter);
    expect(qs).toContain("customer=");
  });
});

describe("isSalesFiltered", () => {
  it("view と page だけ違っても false", () => {
    const f = { ...parseSalesListFilter({}, TODAY), view: "documents" as const, page: 4 };
    expect(isSalesFiltered(f, TODAY)).toBe(false);
    expect(isSalesFiltered({ ...f, unpriced: true }, TODAY)).toBe(true);
  });
});

describe("salesLineCaption", () => {
  const aux = (name: string, q: string, unitName: string) => ({ name, unitName, quantity: d(q) });
  it("数量は最大 3 桁、付帯は 0 を除く", () => {
    expect(salesLineCaption({ unitName: "kg", quantity: d("500"), auxiliaries: [] })).toBe("500kg");
    expect(salesLineCaption({ unitName: "kg", quantity: d("12.3456"), auxiliaries: [] })).toBe("12.346kg");
    expect(
      salesLineCaption({
        unitName: "kg",
        quantity: d("500"),
        auxiliaries: [aux("箱", "0", "箱"), aux("袋", "3", "袋")],
      }),
    ).toBe("500kg（袋 3袋）");
  });
});

describe("surchargeCaption", () => {
  it("名と単価", () => {
    expect(surchargeCaption({ name: "特選", unitPrice: 1200 })).toBe("特選 1,200円");
    expect(surchargeCaption({ name: null, unitPrice: null })).toBeNull();
  });
});

describe("supplierNames", () => {
  it("重複を除いて連結、空は -", () => {
    expect(supplierNames(["A", "B", "A"])).toBe("A、B");
    expect(supplierNames([])).toBe("-");
  });
});

describe("documentDetailTitle", () => {
  it("仕入先 品目。仕入先が無ければ -", () => {
    expect(documentDetailTitle(["A", "A"], "品目：規格1")).toBe("A 品目：規格1");
    expect(documentDetailTitle([], "品目：規格1")).toBe("- 品目：規格1");
  });
});

describe("ラベル", () => {
  it("文言を固定する", () => {
    expect(SHIPPING_LABEL).toEqual({ pending: "未出荷", shipped: "出荷済" });
    expect(SETTLED_LABEL).toEqual({ unsettled: "未算入", settled: "算入済" });
  });
});
