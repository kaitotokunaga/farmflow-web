// 責務: 税率区分と消費税率の世代の入力の単体テスト
import { describe, expect, it } from "vitest";

import { CreateTaxCategoryInput, RatePercent, TaxRateInput } from "./tax-input";

describe("RatePercent", () => {
  it.each(["8", "8.25", "0", "99.99"])("%s を受ける", (v) => expect(RatePercent.safeParse(v).success).toBe(true));
  it.each(["100", "-1", "8.123", "abc", ""])("%s を拒む", (v) => {
    const r = RatePercent.safeParse(v);
    expect(!r.success && r.error.issues[0].message).toBe("0 以上 100 未満、小数 2 桁までで入力してください");
  });
});

it("税率区分は名前を削り、0% の旗を受ける", () =>
  expect(CreateTaxCategoryInput.parse({ name: " 特例 ", isZeroRate: true })).toEqual({
    name: "特例",
    isZeroRate: true,
  }));

it("世代は区分の版と日付を要る", () => {
  const ok = {
    taxCategoryId: "12121212-1212-1212-1212-121212121202",
    categoryVersion: 1,
    ratePercent: "8",
    effectiveFrom: "2019-10-01",
  };
  expect(TaxRateInput.safeParse(ok).success).toBe(true);
  expect(TaxRateInput.safeParse({ ...ok, effectiveFrom: "2019/10/01" }).success).toBe(false);
});
