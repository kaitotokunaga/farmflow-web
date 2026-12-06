// 責務: 規格の単価の改定の規則（単価の引き方・表の前の値段・入力の検証）のテスト
import { describe, expect, it } from "vitest";

import { UNIT_PRICE_MESSAGE } from "./item-input";
import {
  carriedPrices,
  CreatePriceRevisionInput,
  resolveUnitPrice,
  SavePriceCellsInput,
  type RevisionPrice,
} from "./price-revision";

const S = "11111111-1111-4111-8111-111111111111";
const S2 = "22222222-2222-4222-8222-222222222222";
const R = "33333333-3333-4333-8333-333333333333";

const rev = (effectiveFrom: string, purchase: number | null, sales: number | null, specId = S): RevisionPrice => ({
  effectiveFrom,
  specId,
  purchaseUnitPrice: purchase,
  salesUnitPrice: sales,
});

describe("resolveUnitPrice", () => {
  it("改定が無ければ 0", () => {
    expect(resolveUnitPrice([], S, "2026-08-01", "purchase")).toBe(0);
    expect(resolveUnitPrice([], S, "2026-08-01", "sales")).toBe(0);
  });

  it("日付以前で、その側に値がある一番新しい改定を使う", () => {
    const prices = [rev("2026-06-15", 320, null), rev("2026-04-01", 300, 450)];
    expect(resolveUnitPrice(prices, S, "2026-03-31", "purchase")).toBe(0);
    expect(resolveUnitPrice(prices, S, "2026-04-01", "purchase")).toBe(300);
    expect(resolveUnitPrice(prices, S, "2026-06-15", "purchase")).toBe(320);
    expect(resolveUnitPrice(prices, S, "2026-06-15", "sales")).toBe(450);
    expect(resolveUnitPrice(prices, S, "2027-01-01", "sales")).toBe(450);
  });

  it("当初の改定 1 つなら、その日にも後の日にも同じ単価（旧の期待値）", () => {
    const prices = [rev("2000-01-01", 100, 150)];
    for (const d of ["2000-01-01", "2026-12-06"]) {
      expect(resolveUnitPrice(prices, S, d, "purchase")).toBe(100);
      expect(resolveUnitPrice(prices, S, d, "sales")).toBe(150);
    }
  });

  it("別の規格の値は使わない", () => {
    expect(resolveUnitPrice([rev("2026-04-01", 300, 450, S2)], S, "2026-08-01", "sales")).toBe(0);
  });
});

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
