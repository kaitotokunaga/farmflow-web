// 責務: 仕入の明細数量・金額・合計・重量ステータス・表示の結果を固定する。WinUI 版 DocumentAmountServiceTests（仕入）・PurchaseWeightServiceTests・DocumentTotalsDisplayTests・PurchaseDocumentRules の期待値の移し先（「数量 0 = 未確定」は「null = 未確定」に読み替える）
import { describe, expect, it } from "vitest";
import { Decimal } from "@/core/decimal";
import {
  followGross,
  AMOUNT_UNCONFIRMED,
  WEIGHT_STATUS_LABEL,
  containsCategory,
  documentTotals,
  formatLineAmount,
  lineAmount,
  normalizeQuantities,
  settledQuantity,
  totalLines,
  weightStatus,
} from "./purchase-amounts";

const d = Decimal.parse;
const standard = { pricingMode: "standard", requiresStrictInboundQuantity: false } as const;
const weight = { pricingMode: "weight_settlement", requiresStrictInboundQuantity: false } as const;
const strict = { pricingMode: "weight_settlement", requiresStrictInboundQuantity: true } as const;

describe("lineAmount", () => {
  it("負の数量・小数の単価を扱う", () => {
    expect(lineAmount(d("-2"), d("100"), "floor")).toBe(-200);
    expect(lineAmount(d("2"), d("-100"), "floor")).toBe(-200);
    expect(lineAmount(d("1.5"), d("101.25"), "ceiling")).toBe(152);
  });
  it("端数は伝票の規則で丸める", () => {
    expect(lineAmount(d("1.5"), d("101"), "floor")).toBe(151);
    expect(lineAmount(d("1.5"), d("101"), "ceiling")).toBe(152);
  });
  it("小数の桁が多い積", () => {
    expect(lineAmount(d("1.5000"), d("0.333333"), "round_half_up")).toBe(0);
    expect(lineAmount(d("1.5000"), d("0.333334"), "round_half_up")).toBe(1);
    expect(lineAmount(d("-1.5000"), d("0.333334"), "floor")).toBe(-1);
  });
  it("数量が未確定（null）なら金額も未確定", () => {
    expect(lineAmount(null, d("80"), "floor")).toBeNull();
  });
});

describe("normalizeQuantities", () => {
  it("標準は総数量・入庫数量を数量に合わせる", () => {
    const r = normalizeQuantities(standard, { quantity: d("12.5"), grossQuantity: d("1"), inboundQuantity: d("2") });
    expect(r.grossQuantity?.eq(d("12.5"))).toBe(true);
    expect(r.inboundQuantity.eq(d("12.5"))).toBe(true);
    expect(r.quantity?.eq(d("12.5"))).toBe(true);
  });
  it("重量清算（厳密でない）は入庫数量を総数量にする。数量は触らない", () => {
    const r = normalizeQuantities(weight, { quantity: null, grossQuantity: d("42"), inboundQuantity: d("1") });
    expect(r.inboundQuantity.eq(d("42"))).toBe(true);
    expect(r.quantity).toBeNull();
  });
  it("重量清算の清算重量 0 は未確定（null）にする", () => {
    const r = normalizeQuantities(weight, { quantity: d("0.000"), grossQuantity: d("42"), inboundQuantity: null });
    expect(r.quantity).toBeNull();
  });
  it("重量清算（厳密）は入力の入庫数量を残す", () => {
    const r = normalizeQuantities(strict, { quantity: d("80"), grossQuantity: d("100"), inboundQuantity: d("90") });
    expect(r.inboundQuantity.eq(d("90"))).toBe(true);
    expect(r.grossQuantity?.eq(d("100"))).toBe(true);
    expect(r.quantity?.eq(d("80"))).toBe(true);
  });
});

describe("settledQuantity", () => {
  it("重量清算は空・0 が未確定（null）。それ以外はそのまま（負も）", () => {
    expect(settledQuantity("weight_settlement", null)).toBeNull();
    expect(settledQuantity("weight_settlement", d("0"))).toBeNull();
    expect(settledQuantity("weight_settlement", d("-1"))?.eq(d("-1"))).toBe(true);
  });
  it("標準の空は 0、0 は 0（金額は 0 円。保存は入力検証が止める）", () => {
    expect(settledQuantity("standard", null)?.isZero()).toBe(true);
    expect(settledQuantity("standard", d("0"))?.isZero()).toBe(true);
  });
});

describe("documentTotals", () => {
  it("外税と内税を分けて足す", () => {
    expect(
      documentTotals([
        { lineAmount: 100, unitPriceTaxMode: "exclusive" },
        { lineAmount: 200, unitPriceTaxMode: "inclusive" },
      ]),
    ).toEqual({ taxExcluded: 100, taxIncluded: 200, unconfirmed: false });
  });
  it("未確定の行は足さず、伝票を未確定にする", () => {
    expect(
      documentTotals([
        { lineAmount: 100, unitPriceTaxMode: "exclusive" },
        { lineAmount: null, unitPriceTaxMode: "exclusive" },
      ]),
    ).toEqual({ taxExcluded: 100, taxIncluded: 0, unconfirmed: true });
  });
  it("明細がなければ 0", () => {
    expect(documentTotals([])).toEqual({ taxExcluded: 0, taxIncluded: 0, unconfirmed: false });
  });
});

describe("weightStatus", () => {
  const w = (quantity: string | null) => ({
    pricingMode: "weight_settlement" as const,
    quantity: quantity === null ? null : d(quantity),
  });
  const s = { pricingMode: "standard" as const, quantity: d("5") };
  it("標準だけなら対象外", () => expect(weightStatus([s])).toBe("not_applicable"));
  it("明細がなければ対象外", () => expect(weightStatus([])).toBe("not_applicable"));
  it("清算数量が入っていれば確定（負も）", () => {
    expect(weightStatus([w("8")])).toBe("confirmed");
    expect(weightStatus([w("-1")])).toBe("confirmed");
  });
  it("清算数量が未入力（null）なら未確定。標準が混ざっても未確定", () => {
    expect(weightStatus([w(null)])).toBe("unconfirmed");
    expect(weightStatus([s, w(null)])).toBe("unconfirmed");
  });
  it("表示名", () => {
    expect(WEIGHT_STATUS_LABEL).toEqual({
      confirmed: "清算重量確定済",
      not_applicable: "-",
      unconfirmed: "清算重量未確定",
    });
  });
});

describe("表示", () => {
  it("totalLines は外税だけ・内税だけ・混在・全部 0", () => {
    const t = (taxExcluded: number, taxIncluded: number) =>
      totalLines({ taxExcluded, taxIncluded, unconfirmed: false });
    expect(t(500, 0)).toEqual(["外税 500 円"]);
    expect(t(0, 300)).toEqual(["内税 300 円"]);
    expect(t(1000, 2000)).toEqual(["外税 1,000 円", "内税 2,000 円"]);
    expect(t(0, 0)).toEqual(["外税 0 円"]);
  });
  it("totalLines は未確定なら「未確定」だけ", () => {
    expect(totalLines({ taxExcluded: 100, taxIncluded: 0, unconfirmed: true })).toEqual([AMOUNT_UNCONFIRMED]);
  });
  it("formatLineAmount", () => {
    expect(formatLineAmount(999, "exclusive")).toBe("外税 999 円");
    expect(formatLineAmount(888, "inclusive")).toBe("内税 888 円");
    expect(formatLineAmount(-0, "exclusive")).toBe("外税 0 円");
    expect(formatLineAmount(null, "exclusive")).toBe("未確定");
  });
});

describe("containsCategory", () => {
  it("明細のどれかが区分に属すれば true", () => {
    expect(containsCategory(["a", "b"], "b")).toBe(true);
    expect(containsCategory(["a"], "b")).toBe(false);
    expect(containsCategory([], "a")).toBe(false);
  });
});

describe("followGross（重量清算＋厳密 ON の入庫重量。WinUI purchase.md: 入庫数量＝総数量のときだけ追従）", () => {
  it("入庫が空なら総重量に合わせる", () => {
    expect(followGross({ grossQuantity: "", inboundQuantity: "" }, "5")).toBe("5");
  });
  it("入庫が前の総重量と同じ（数として）なら追従する", () => {
    expect(followGross({ grossQuantity: "10", inboundQuantity: "10" }, "12")).toBe("12");
    expect(followGross({ grossQuantity: "10", inboundQuantity: "10.0" }, "12")).toBe("12");
  });
  it("入庫を手で変えていれば残す", () => {
    expect(followGross({ grossQuantity: "10", inboundQuantity: "9" }, "12")).toBe("9");
  });
});
