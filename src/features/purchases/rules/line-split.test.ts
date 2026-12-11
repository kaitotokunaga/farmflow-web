// 責務: 仕入明細の振り分け（総重量の割り算と入力）の単体テスト
import { describe, expect, it } from "vitest";

import { Decimal } from "@/core/decimal";

import {
  isSplittable,
  splitAuxiliaries,
  SPLIT_AUXILIARY_MESSAGE,
  SPLIT_GROSS_MESSAGE,
  splitLine,
  SplitLineInput,
} from "./line-split";

const d = Decimal.parse;
const text = (r: ReturnType<typeof splitLine>) =>
  r.ok ? { rest: r.rest.toString(), part: r.part.toString() } : r.fieldErrors;

describe("splitLine", () => {
  it("元の総重量から振り分ける分を引く", () => {
    expect(text(splitLine(d("1000"), d("400")))).toEqual({ rest: "600", part: "400" });
  });

  it.each(["1000", "1200", "0", "-1"])("振り分ける総重量が %s なら誤り", (g) => {
    expect(splitLine(d("1000"), d(g))).toEqual({ ok: false, fieldErrors: { grossQuantity: [SPLIT_GROSS_MESSAGE] } });
  });
});

describe("splitAuxiliaries", () => {
  const BOX = "33333333-3333-4333-8333-333333333333";
  const BAG = "44444444-4444-4444-8444-444444444444";
  const original = [{ typeId: BOX, quantity: d("10") }];
  const part = (typeId: string, quantity: string) => ({ auxiliaryQuantityTypeId: typeId, quantity: d(quantity) });
  const text = (r: ReturnType<typeof splitAuxiliaries>) =>
    r.ok
      ? {
          rest: r.rest.map((a) => [a.typeId, a.quantity.toString()]),
          part: r.part.map((a) => [a.typeId, a.quantity.toString()]),
        }
      : r.fieldErrors;

  it("10 箱のうち 4 箱を分けると、元 6・新 4", () => {
    expect(text(splitAuxiliaries(original, [part(BOX, "4")]))).toEqual({ rest: [[BOX, "6"]], part: [[BOX, "4"]] });
  });

  it("全部（10）も分けられる。0 と空は新しい明細に付けない", () => {
    expect(text(splitAuxiliaries(original, [part(BOX, "10")]))).toEqual({ rest: [[BOX, "0"]], part: [[BOX, "10"]] });
    expect(text(splitAuxiliaries(original, [part(BOX, "0")]))).toEqual({ rest: [[BOX, "10"]], part: [] });
    expect(text(splitAuxiliaries(original, []))).toEqual({ rest: [[BOX, "10"]], part: [] });
  });

  it.each([
    ["元より多い", BOX, "11"],
    ["負", BOX, "-1"],
    ["元に無い区分", BAG, "1"],
  ])("%s なら誤り", (_, typeId, q) => {
    expect(splitAuxiliaries(original, [part(typeId, q)])).toEqual({
      ok: false,
      fieldErrors: { [`auxiliaries.${typeId}`]: [SPLIT_AUXILIARY_MESSAGE] },
    });
  });

  it("同じ区分を 2 度は誤り", () => {
    expect(splitAuxiliaries(original, [part(BOX, "1"), part(BOX, "1")]).ok).toBe(false);
  });
});

describe("isSplittable", () => {
  const line = { weightSettlement: true, settled: false, grossQuantity: d("10") };
  it("重量清算で未確定・総重量が正なら振り分けられる", () => expect(isSplittable(line)).toBe(true));
  it.each([
    ["標準の区分", { weightSettlement: false }],
    ["確定済み", { settled: true }],
    ["総重量が無い", { grossQuantity: null }],
    ["総重量が負", { grossQuantity: d("-1") }],
  ])("%s なら振り分けられない", (_, o) => expect(isSplittable({ ...line, ...o })).toBe(false));
});

describe("SplitLineInput", () => {
  const base = {
    documentId: "11111111-1111-4111-8111-111111111111",
    version: 1,
    lineId: "22222222-2222-4222-8222-222222222222",
    grossQuantity: "400",
    quantity: "390",
    unitPrice: "120",
  };

  it("正しい入力は通る", () => {
    const r = SplitLineInput.parse(base);
    expect(r.quantity?.toString()).toBe("390");
  });

  it.each(["", "0"])("清算重量が「%s」なら誤り", (q) => {
    expect(SplitLineInput.safeParse({ ...base, quantity: q }).success).toBe(false);
  });

  it("付帯と移す紐づけは既定で空。付帯の空は 0", () => {
    const r = SplitLineInput.parse(base);
    expect(r.auxiliaries).toEqual([]);
    expect(r.moveAllocationIds).toEqual([]);
    const a = SplitLineInput.parse({
      ...base,
      auxiliaries: [{ auxiliaryQuantityTypeId: base.lineId, quantity: "" }],
      moveAllocationIds: [base.documentId],
    });
    expect(a.auxiliaries[0].quantity.toString()).toBe("0");
    expect(a.moveAllocationIds).toEqual([base.documentId]);
  });

  it("単価の空は誤り", () => {
    expect(SplitLineInput.safeParse({ ...base, unitPrice: "" }).success).toBe(false);
  });

  it("振り分ける総重量の空は誤り", () => {
    expect(SplitLineInput.safeParse({ ...base, grossQuantity: "" }).success).toBe(false);
  });
});
