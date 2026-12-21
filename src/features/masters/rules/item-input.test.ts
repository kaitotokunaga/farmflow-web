// 責務: 品目と規格の入力の規則のテスト
import { describe, expect, it } from "vitest";

import {
  CreateItemInput,
  ReorderSpecsInput,
  SpecRowInput,
  StockThreshold,
  StockThresholdInput,
  THRESHOLD_FORMAT_MESSAGE,
  THRESHOLD_REQUIRED_MESSAGE,
  THRESHOLD_ORDER_MESSAGE,
  THRESHOLD_PAIR_MESSAGE,
  UNIT_PRICE_MESSAGE,
  UnitPrice,
  UpdateItemInput,
} from "./item-input";

const id = "12121212-1212-1212-1212-121212121202";
const row = {
  name: "L",
  memo: "",
  isSuspended: false,
  stockLow: "",
  stockMax: "",
};
const item = {
  id,
  version: 1,
  name: "トマト",
  categoryId: id,
  unitId: id,
  memo: "",
  stockLow: "",
  stockMax: "",
  specs: [row],
};
const th = (stockLow: string, stockMax: string) => StockThreshold.safeParse({ stockLow, stockMax });

describe("StockThreshold", () => {
  it("両方空なら両方 null", () => {
    expect(th("", " ").data).toEqual({ stockLow: null, stockMax: null });
  });
  it("数はそのまま", () => {
    expect(th("2.5", "10").data).toEqual({ stockLow: "2.5", stockMax: "10" });
  });
  it("片方だけは stockMax に誤り", () => {
    for (const r of [th("1", ""), th("", "1")]) {
      expect(r.error?.issues[0]).toMatchObject({ message: THRESHOLD_PAIR_MESSAGE, path: ["stockMax"] });
    }
  });
  it("下限 > 上限は誤り。等しいのは通る", () => {
    expect(th("5", "4").error?.issues[0]).toMatchObject({ message: THRESHOLD_ORDER_MESSAGE, path: ["stockMax"] });
    expect(th("4", "4").success).toBe(true);
  });
  it("負・小数 5 桁・数でないものは拒む", () => {
    expect(th("-1", "5").success).toBe(false);
    expect(th("1", "1.23456").success).toBe(false);
    expect(th("abc", "5").success).toBe(false);
    expect(th("0.1234", "1").success).toBe(true);
  });
  it("整数 15 桁は拒む（列は numeric(18,4)）。14 桁は通る", () => {
    expect(th("1", "123456789012345").success).toBe(false);
    expect(th("1", "12345678901234").success).toBe(true);
  });
});

describe("UnitPrice", () => {
  it("0 以上の整数だけ通す", () => {
    expect(UnitPrice.safeParse(0).success).toBe(true);
    for (const v of [-1, 1.5, NaN, 2_147_483_648]) {
      expect(UnitPrice.safeParse(v).error?.issues[0]?.message).toBe(UNIT_PRICE_MESSAGE);
    }
  });
});

describe("SpecRowInput", () => {
  it("正しい行は閾値が正規化される", () => {
    expect(SpecRowInput.parse(row)).toMatchObject({ stockLow: null, stockMax: null });
  });
  it("__BASE__・空白だけの名前を拒む", () => {
    expect(SpecRowInput.safeParse({ ...row, name: "__BASE__" }).success).toBe(false);
    expect(SpecRowInput.safeParse({ ...row, name: "  " }).success).toBe(false);
  });
  it("閾値の誤り", () => {
    expect(SpecRowInput.safeParse({ ...row, stockLow: "1" }).success).toBe(false);
  });
});

describe("UpdateItemInput / CreateItemInput / ReorderSpecsInput", () => {
  it("品目の閾値も正規化され、規格の誤りも拾う", () => {
    expect(UpdateItemInput.parse({ ...item, stockLow: "1", stockMax: "2" })).toMatchObject({
      stockLow: "1",
      stockMax: "2",
    });
    expect(UpdateItemInput.safeParse({ ...item, stockLow: "3", stockMax: "2" }).success).toBe(false);
    expect(UpdateItemInput.safeParse({ ...item, specs: [{ ...row, name: "__BASE__" }] }).success).toBe(false);
  });
  it("同じ規格の id が 2 回あれば拒む", () => {
    const id = "11111111-1111-1111-1111-111111111111";
    expect(
      UpdateItemInput.safeParse({
        ...item,
        specs: [
          { ...row, id },
          { ...row, id, name: "別" },
        ],
      }).success,
    ).toBe(false);
  });
  it("作成は名称・区分・単位", () => {
    expect(CreateItemInput.safeParse({ name: " ", categoryId: id, unitId: id }).success).toBe(false);
    expect(CreateItemInput.safeParse({ name: "a", categoryId: id, unitId: id }).success).toBe(true);
  });
  it("並べ替えは 1 件以上", () => {
    expect(ReorderSpecsInput.safeParse({ itemId: id, ids: [] }).success).toBe(false);
    expect(ReorderSpecsInput.safeParse({ itemId: id, ids: [id] }).success).toBe(true);
  });
});

describe("StockThresholdInput", () => {
  const base = { target: "item" as const, id, version: 1 };
  const msg = (stockMax: string, stockLow: string) => {
    const r = StockThresholdInput.safeParse({ ...base, stockMax, stockLow });
    return r.success ? null : r.error.issues[0]!.message;
  };
  it("どちらかが空なら入力を求める", () => {
    expect(msg("", "1")).toBe(THRESHOLD_REQUIRED_MESSAGE);
    expect(msg("5", "")).toBe(THRESHOLD_REQUIRED_MESSAGE);
  });
  it("下限 > 上限は誤り、同じ値は通る", () => {
    expect(msg("5", "6")).toBe(THRESHOLD_ORDER_MESSAGE);
    expect(msg("5", "5")).toBeNull();
  });
  it("負の数は誤り", () => {
    expect(msg("5", "-1")).not.toBeNull();
  });
  it("負・数でない・桁あふれの文言は、整数と小数の桁の上限を出す（F-046。マスタの画面と同じ）", () => {
    const text = "在庫閾値は 0 以上の数で入力してください（整数は14桁、小数は4桁まで）。";
    expect(THRESHOLD_FORMAT_MESSAGE).toBe(text);
    for (const [max, low] of [
      ["5", "-1"],
      ["abc", "1"],
      ["123456789012345", "1"],
      ["5", "0.00001"],
    ]) {
      expect(msg(max!, low!)).toBe(text);
    }
    expect(th("1", "123456789012345").error?.issues[0]?.message).toBe(text);
  });
  it("列（numeric(18,4)）に入らない桁は誤り。整数 14 桁・小数 4 桁は通る", () => {
    expect(msg("123456789012345", "1")).not.toBeNull();
    expect(msg("12345678901234", "1")).toBeNull();
    expect(msg("5", "0.00001")).not.toBeNull();
    expect(msg("5", "0.0001")).toBeNull();
  });
});
