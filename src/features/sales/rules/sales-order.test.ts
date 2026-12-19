// 責務: 受注の入力（保存・削除）の検証の確認
import { describe, expect, it } from "vitest";

import { DECIMAL_MESSAGE } from "@/core/decimal-text";

import { CUSTOMER_REQUIRED } from "./sales-input";
import {
  DeleteSalesOrderInput,
  ORDER_CATEGORY_REQUIRED,
  ORDER_QUANTITY_MESSAGE,
  ORDER_SPEC_REQUIRED,
  SaveSalesOrderInput,
  orderQuantityText,
} from "./sales-order";
import { Decimal } from "@/core/decimal";

const ID = "11111111-1111-1111-1111-111111111111";
const order = (over: Record<string, unknown> = {}) => ({
  id: null,
  partnerId: ID,
  categoryId: ID,
  specId: ID,
  quantity: "12.5",
  dueDate: "2090-01-20",
  memo: "",
  ...over,
});
const messages = (v: unknown) => {
  const r = SaveSalesOrderInput.safeParse(v);
  return r.success ? [] : r.error.issues.map((i) => i.message);
};

describe("SaveSalesOrderInput", () => {
  it("そろっていれば通り、数量は Decimal", () => {
    const r = SaveSalesOrderInput.parse(order());
    expect(r.quantity?.toKey()).toBe("12.5");
    expect(r.dueDate).toBe("2090-01-20");
  });
  it("得意先・区分・規格のどれかが空なら誤り", () => {
    expect(messages(order({ partnerId: "" }))).toEqual([CUSTOMER_REQUIRED]);
    expect(messages(order({ categoryId: "" }))).toEqual([ORDER_CATEGORY_REQUIRED]);
    expect(messages(order({ specId: "" }))).toEqual([ORDER_SPEC_REQUIRED]);
  });
  it("数量の空は null（数量未定）", () =>
    expect(SaveSalesOrderInput.parse(order({ quantity: " " })).quantity).toBeNull());
  it("数量 0・負は誤り。数でないものも誤り", () => {
    expect(messages(order({ quantity: "0" }))).toEqual([ORDER_QUANTITY_MESSAGE]);
    expect(messages(order({ quantity: "-1" }))).toEqual([ORDER_QUANTITY_MESSAGE]);
    expect(messages(order({ quantity: "abc" }))).toEqual([DECIMAL_MESSAGE]);
  });
  it("予定日の空は null。日付でないものは誤り", () => {
    expect(SaveSalesOrderInput.parse(order({ dueDate: "" })).dueDate).toBeNull();
    expect(SaveSalesOrderInput.parse(order({ dueDate: null })).dueDate).toBeNull();
    expect(messages(order({ dueDate: "2090-13-01" }))).toHaveLength(1);
  });
  it("削除は ID が要る", () => {
    expect(DeleteSalesOrderInput.safeParse({ id: ID }).success).toBe(true);
    expect(DeleteSalesOrderInput.safeParse({ id: "" }).success).toBe(false);
  });
});

describe("orderQuantityText", () => {
  it("数量と単位。未定は「数量未定」", () => {
    expect(orderQuantityText(Decimal.parse("12.50"), "kg")).toBe("12.5kg");
    expect(orderQuantityText(null, "kg")).toBe("数量未定");
  });
});
