// 責務: 規格の単価の改定の規則（表の前の値段・入力の検証）のテスト
import { describe, expect, it } from "vitest";

import { UNIT_PRICE_MESSAGE } from "./item-input";
import { carriedPrices, CreatePriceRevisionInput, SavePriceCellsInput } from "./price-revision";

const S = "11111111-1111-4111-8111-111111111111";
const R = "33333333-3333-4333-8333-333333333333";

describe("carriedPrices", () => {
  it("空欄に前の値段が入る", () => {
    expect(carriedPrices([300, null, null, 320, null])).toEqual([null, 300, 300, null, 320]);
  });
  it("前に値が無い空欄は null", () => {
    expect(carriedPrices([null, 100])).toEqual([null, null]);
  });
});

describe("入力", () => {
  it("改定日が空なら誤り", () => {
    const r = CreatePriceRevisionInput.safeParse({ effectiveFrom: "", memo: "" });
    expect(r.success).toBe(false);
    expect(r.error?.issues[0].message).toBe("改定日を入力してください。");
  });

  it("存在しない日付は拒む", () => {
    const r = CreatePriceRevisionInput.safeParse({ effectiveFrom: "2026-02-30", memo: "" });
    expect(r.success).toBe(false);
    expect(r.error?.issues[0].message).toBe("改定日を入力してください。");
  });

  it("同じ改定が 2 回あれば拒む", () => {
    const rv = { id: R, version: 1, cells: [] };
    const r = SavePriceCellsInput.safeParse({ revisions: [rv, rv] });
    expect(r.success).toBe(false);
    expect(r.error?.issues[0].message).toBe("並びに同じ行が 2 回あります");
  });

  const save = (cells: unknown[]) => SavePriceCellsInput.safeParse({ revisions: [{ id: R, version: 1, cells }] });

  it.each([-1, 1.5, NaN])("単価 %s は拒む", (v) => {
    const r = save([{ specId: S, purchaseUnitPrice: v, salesUnitPrice: null }]);
    expect(r.success).toBe(false);
    expect(r.error?.issues[0].message).toBe(UNIT_PRICE_MESSAGE);
  });

  it("null は通る", () => {
    expect(save([{ specId: S, purchaseUnitPrice: null, salesUnitPrice: 0 }]).success).toBe(true);
  });

  it("同じ改定・同じ規格が 2 回あれば拒む", () => {
    const cell = { specId: S, purchaseUnitPrice: 1, salesUnitPrice: 1 };
    const r = save([cell, cell]);
    expect(r.success).toBe(false);
    expect(r.error?.issues[0].message).toBe("並びに同じ行が 2 回あります");
  });

  it("revisions は 1 件以上", () => {
    expect(SavePriceCellsInput.safeParse({ revisions: [] }).success).toBe(false);
  });
});
