import { describe, expect, it } from "vitest";

import type { DateOnly } from "@/core/primitives";

import { parseFlowFilter, SettleLineInput, toFlowQuery } from "./supplier-flow";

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
