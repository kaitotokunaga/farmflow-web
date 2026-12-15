import { describe, expect, it } from "vitest";
import { Decimal } from "@/core/decimal";
import { lineCaption, salesLineCaption } from "./line-caption";

const d = Decimal.parse;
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

describe("salesLineCaption", () => {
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
