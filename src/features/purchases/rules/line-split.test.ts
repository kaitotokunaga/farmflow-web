// 責務: 仕入明細の振り分け（総重量・入庫重量の割り算と入力）の単体テスト
import { describe, expect, it } from "vitest";

import { Decimal } from "@/core/decimal";

import { isSplittable, SPLIT_GROSS_MESSAGE, SPLIT_INBOUND_MESSAGE, splitLine, SplitLineInput } from "./line-split";

const d = Decimal.parse;
const orig = (gross: string, inbound: string, strict: boolean) => ({
  grossQuantity: d(gross),
  inboundQuantity: d(inbound),
  strict,
});
const text = (r: ReturnType<typeof splitLine>) =>
  r.ok
    ? {
        rest: [r.rest.grossQuantity.toString(), r.rest.inboundQuantity.toString()],
        part: [r.part.grossQuantity.toString(), r.part.inboundQuantity.toString()],
      }
    : r.fieldErrors;

describe("splitLine", () => {
  it("厳密でない区分は入庫重量が総重量の写しになる", () => {
    expect(text(splitLine(orig("1000", "1000", false), { grossQuantity: d("400"), inboundQuantity: d("1") }))).toEqual({
      rest: ["600", "600"],
      part: ["400", "400"],
    });
  });

  it("厳密な区分は入庫重量を入力から引く", () => {
    expect(text(splitLine(orig("1000", "950", true), { grossQuantity: d("400"), inboundQuantity: d("380") }))).toEqual({
      rest: ["600", "570"],
      part: ["400", "380"],
    });
  });

  it("厳密な区分で入庫重量が空なら振り分ける総重量を使う", () => {
    expect(text(splitLine(orig("1000", "1000", true), { grossQuantity: d("400"), inboundQuantity: null }))).toEqual({
      rest: ["600", "600"],
      part: ["400", "400"],
    });
  });

  it.each(["1000", "1200", "0", "-1"])("振り分ける総重量が %s なら誤り", (g) => {
    expect(splitLine(orig("1000", "1000", false), { grossQuantity: d(g), inboundQuantity: null })).toEqual({
      ok: false,
      fieldErrors: { grossQuantity: [SPLIT_GROSS_MESSAGE] },
    });
  });

  it.each(["950", "0"])("厳密な区分で入庫重量が %s なら誤り", (i) => {
    expect(splitLine(orig("1000", "950", true), { grossQuantity: d("400"), inboundQuantity: d(i) })).toEqual({
      ok: false,
      fieldErrors: { inboundQuantity: [SPLIT_INBOUND_MESSAGE] },
    });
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
    inboundQuantity: "",
    quantity: "390",
    unitPrice: "120",
  };

  it("正しい入力は通る（入庫重量の空は null）", () => {
    const r = SplitLineInput.parse(base);
    expect(r.inboundQuantity).toBeNull();
    expect(r.quantity?.toString()).toBe("390");
  });

  it.each(["", "0"])("清算重量が「%s」なら誤り", (q) => {
    expect(SplitLineInput.safeParse({ ...base, quantity: q }).success).toBe(false);
  });

  it("単価の空は誤り", () => {
    expect(SplitLineInput.safeParse({ ...base, unitPrice: "" }).success).toBe(false);
  });

  it("振り分ける総重量の空は誤り", () => {
    expect(SplitLineInput.safeParse({ ...base, grossQuantity: "" }).success).toBe(false);
  });
});
