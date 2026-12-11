// 責務: 仕入先ごとの流れの URL 条件・確定の入力・表示の整形の単体テスト
import { describe, expect, it } from "vitest";

import type { DateOnly } from "@/core/primitives";

import {
  flowAmountText,
  flowDifferenceText,
  flowPurchaseTotalText,
  flowUnitPriceText,
  parseFlowFilter,
  SettleLineInput,
  toFlowQuery,
} from "./supplier-flow";

const TODAY = "2026-12-09" as DateOnly;
const P = "11111111-1111-4111-8111-111111111111";
const I = "22222222-2222-4222-8222-222222222222";

describe("parseFlowFilter / toFlowQuery", () => {
  it("空なら仕入先・品目は null、期間は当月", () => {
    expect(parseFlowFilter({}, TODAY)).toEqual({ partnerId: null, itemId: null, from: "2026-12-01", to: "2026-12-31" });
  });

  it("不正な ID は null", () => {
    expect(parseFlowFilter({ partner: "x", item: "1" }, TODAY)).toMatchObject({ partnerId: null, itemId: null });
  });

  it("toFlowQuery と往復で同じ", () => {
    const f = parseFlowFilter({ partner: P, item: I, from: "2026-10-01", to: "2026-11-15" }, TODAY);
    expect(f).toEqual({ partnerId: P, itemId: I, from: "2026-10-01", to: "2026-11-15" });
    expect(parseFlowFilter(Object.fromEntries(new URLSearchParams(toFlowQuery(f))), TODAY)).toEqual(f);
  });
});

describe("SettleLineInput", () => {
  const base = { documentId: P, version: 1, lineId: I, unitPrice: "200" };
  it("清算重量の空は null（未確定）", () => {
    expect(SettleLineInput.parse({ ...base, quantity: "" }).quantity).toBeNull();
  });
  it("単価の空・数でない清算重量は拒む", () => {
    expect(SettleLineInput.safeParse({ ...base, quantity: "1", unitPrice: "" }).success).toBe(false);
    expect(SettleLineInput.safeParse({ ...base, quantity: "abc" }).success).toBe(false);
  });
});

describe("表示の整形", () => {
  it("単価 0 は単価未入力、ほかはそのまま", () => {
    expect(flowUnitPriceText("0")).toBe("単価未入力");
    expect(flowUnitPriceText("12.5")).toBe("12.5");
  });

  it("行の金額は税区分つき、未確定は空", () => {
    expect(flowAmountText(1200, "exclusive")).toBe("外税 1,200 円");
    expect(flowAmountText(1200, "inclusive")).toBe("内税 1,200 円");
    expect(flowAmountText(null, "exclusive")).toBe("");
  });

  it("合計は外税・内税を分け、0 の区分は出さず、両方 0 なら外税 0 円", () => {
    const t = { gross: "10", settled: "8", unsettledCount: 1 };
    expect(flowPurchaseTotalText({ ...t, taxExcluded: 1000, taxIncluded: 2000 })).toBe(
      "総重量 10・清算重量 8・金額 外税 1,000 円／内税 2,000 円・未確定 1 件",
    );
    expect(flowPurchaseTotalText({ ...t, taxExcluded: 0, taxIncluded: 2000 })).toContain("金額 内税 2,000 円・");
    expect(flowPurchaseTotalText({ ...t, taxExcluded: 0, taxIncluded: 0 })).toContain("金額 外税 0 円・");
  });

  it("差は 総重量 − 紐づいた kg。越えると負（警告しない）、総重量が無ければ空", () => {
    expect(flowDifferenceText("500", "300")).toBe("200");
    expect(flowDifferenceText("10.5", "0")).toBe("10.5");
    expect(flowDifferenceText("100", "120.5")).toBe("-20.5");
    expect(flowDifferenceText(null, "300")).toBe("");
  });
});
