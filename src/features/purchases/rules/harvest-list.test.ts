// 責務: 収穫一覧の条件・明細の見出し・品目別数量の文を固定する。WinUI 版 DocumentLineDetailDisplay（FormatHarvestLine）の期待値の移し先
import { describe, expect, it } from "vitest";
import { Decimal } from "@/core/decimal";
import {
  defaultHarvestFilter,
  harvestLineTitle,
  parseHarvestFilter,
  specQuantityText,
  toHarvestQuery,
} from "./harvest-list";
import { lineCaption } from "@/core/line-caption";

const today = "2026-12-07";
const C = "11111111-1111-1111-1111-111111111111";
const S = "22222222-2222-2222-2222-222222222222";

describe("harvestLineTitle", () => {
  it("区分を品目の左に空白で置く（区分が空なら -）", () => {
    expect(harvestLineTitle("さつまいも", "紅はるか：2L")).toBe("さつまいも 紅はるか：2L");
    expect(harvestLineTitle("", "紅はるか")).toBe("- 紅はるか");
  });
  it("数量は lineCaption の標準の形（補助項目つき）", () => {
    const base = {
      pricingMode: "standard",
      unitName: "kg",
      grossQuantity: null,
      quantity: Decimal.parse("10"),
    } as const;
    expect(lineCaption({ ...base, auxiliaries: [] })).toBe("10kg");
    expect(
      lineCaption({ ...base, auxiliaries: [{ name: "パレット", unitName: "枚", quantity: Decimal.parse("12") }] }),
    ).toBe("10kg（パレット 12枚）");
  });
});

describe("parseHarvestFilter", () => {
  it("区分が無ければ品目は無視", () => expect(parseHarvestFilter({ spec: S }, today).specId).toBeNull());
  it("区分と品目は両方残る", () => {
    const f = parseHarvestFilter({ category: C, spec: S }, today);
    expect([f.categoryId, f.specId]).toEqual([C, S]);
  });
  it("不正な値は既定", () => {
    expect(parseHarvestFilter({ from: "x", to: "2026-13-40", category: "z", page: "0" }, today)).toEqual(
      defaultHarvestFilter(today),
    );
  });
  it("往復", () => {
    const f = { from: "2026-10-01", to: "2026-11-15", categoryId: C, specId: S, q: "紅", page: 3 };
    const q = Object.fromEntries(new URLSearchParams(toHarvestQuery(f, today)));
    expect(parseHarvestFilter(q, today)).toEqual(f);
    expect(toHarvestQuery(defaultHarvestFilter(today), today)).toBe("");
  });
});

describe("specQuantityText", () => {
  it("品目 数量単位", () =>
    expect(specQuantityText({ label: "紅はるか：2L", unitName: "kg", quantity: Decimal.parse("120.5") })).toBe(
      "紅はるか：2L 120.5kg",
    ));
  // WinUI の月次カード {g.Quantity:0.#}
  it.each([
    ["1.25", "1.3"],
    ["1.24", "1.2"],
    ["3.0", "3"],
  ])("数量は小数 1 桁まで（%s → %s）", (q, text) =>
    expect(specQuantityText({ label: "a", unitName: "kg", quantity: Decimal.parse(q) })).toBe(`a ${text}kg`),
  );
});
