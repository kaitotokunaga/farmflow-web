import { describe, expect, it } from "vitest";
import { Decimal } from "@/core/decimal";
import {
  adjustmentSummary,
  auxDeltaText,
  auxRemainLine,
  breakdownLabel,
  cardTitle,
  documentHref,
  documentSummary,
  quantityDelta,
  quantityLine,
  stocktakeQuantityLine,
} from "./inventory-text";

const D = (n: number | string) => Decimal.parse(String(n));

describe("adjustmentSummary", () => {
  it("理由と前後の数量（小数 1 桁・3 桁区切り）", () => {
    expect(adjustmentSummary("discard", D(1234), D("1000.25"))).toBe("破棄（1,234.0→1,000.3）");
    expect(adjustmentSummary("weight_change", D(1), D(2))).toBe("重量変化（1.0→2.0）");
  });
});

describe("documentSummary", () => {
  it("伝票番号。清算重量が空なら（重量未確定）", () => {
    expect(documentSummary("P-0001", false)).toBe("P-0001");
    expect(documentSummary("P-0001", true)).toBe("P-0001（重量未確定）");
  });
});

describe("quantityLine", () => {
  it("付帯は名前の順。残が 0 のものは出さない", () => {
    expect(
      quantityLine(D(1250), "kg", [
        { name: "箱", unitName: "個", quantity: D(80) },
        { name: "パレット", unitName: "枚", quantity: D(12) },
      ]),
    ).toBe("1,250.0kg（パレット 12枚、箱 80個）");
    expect(quantityLine(D(300), "kg", [{ name: "箱", unitName: "個", quantity: D(0) }])).toBe("300.0kg");
    expect(quantityLine(D(0), "kg", [{ name: "箱", unitName: "個", quantity: D(2) }])).toBe("0.0kg（箱 2個）");
    // 本体は N1、付帯は 0.###（WinUI LineAuxiliaryQuantityHelper / ReadModels）
    expect(quantityLine(D("12.3456"), "kg", [{ name: "箱", unitName: "個", quantity: D("1.23456") }])).toBe(
      "12.3kg（箱 1.235個）",
    );
  });
});

describe("stocktakeQuantityLine", () => {
  it("棚卸の確認の数量行。付帯は欄の順のまま、0 も出す（WinUI LineAuxiliaryQuantityHelper.FormatQuantityWithAuxiliary）", () => {
    expect(
      stocktakeQuantityLine(D(10), "kg", [
        { name: "箱", unitName: "個", quantity: D(80) },
        { name: "パレット", unitName: "枚", quantity: D(0) },
      ]),
    ).toBe("10.0kg（箱 80個、パレット 0枚）");
    expect(stocktakeQuantityLine(D(10), "kg", [{ name: "パレット", unitName: "枚", quantity: D(0) }])).toBe(
      "10.0kg（パレット 0枚）",
    );
    expect(stocktakeQuantityLine(D("1234.56"), "kg", [])).toBe("1,234.6kg");
  });
});

describe("auxRemainLine", () => {
  it("ログの上の付帯残。名前の順、0 は出さない。無ければ空", () => {
    expect(
      auxRemainLine([
        { name: "箱", unitName: "個", quantity: D(80) },
        { name: "パレット", unitName: "枚", quantity: D(16) },
        { name: "袋", unitName: "枚", quantity: D(0) },
      ]),
    ).toBe("付帯残: パレット 16枚、箱 80個");
    expect(auxRemainLine([{ name: "箱", unitName: "個", quantity: D(0) }])).toBe("");
  });
});

describe("auxDeltaText", () => {
  it("正に + を付ける。無ければ —", () => {
    expect(
      auxDeltaText([
        { name: "パレット", unitName: "枚", quantity: D(20) },
        { name: "箱", unitName: "個", quantity: D(-4) },
      ]),
    ).toBe("パレット +20枚／箱 -4個");
    expect(auxDeltaText([])).toBe("—");
  });
  it("丸めて 0 なら符号なしの 0（+0.###;-0.###;0）", () => {
    expect(
      auxDeltaText([
        { name: "箱", unitName: "個", quantity: D("0.0004") },
        { name: "袋", unitName: "枚", quantity: D("-0.0004") },
        { name: "紙", unitName: "枚", quantity: D("0.0005") },
      ]),
    ).toBe("箱 0個／袋 0枚／紙 +0.001枚");
  });
});

describe("breakdownLabel", () => {
  it("品目単位は 仕入先：規格（仕入先なしは（仕入先なし））、分けない区分は規格か —。品目×規格は仕入先", () => {
    expect(breakdownLabel("item", { partnerName: "仕入先A", split: true, specName: "2L" })).toBe("仕入先A：2L");
    expect(breakdownLabel("item", { partnerName: null, split: true, specName: "2L" })).toBe("（仕入先なし）：2L");
    expect(breakdownLabel("item", { partnerName: null, split: false, specName: "2L" })).toBe("2L");
    expect(breakdownLabel("item", { partnerName: null, split: false, specName: null })).toBe("—");
    expect(breakdownLabel("item", { partnerName: "仕入先A", split: true, specName: null })).toBe("仕入先A");
    expect(breakdownLabel("item", { partnerName: null, split: true, specName: null })).toBe("（仕入先なし）");
    expect(breakdownLabel("spec", { partnerName: "仕入先A", split: true, specName: "2L" })).toBe("仕入先A");
    expect(breakdownLabel("spec", { partnerName: null, split: true, specName: "2L" })).toBe("（仕入先なし）");
  });
});

describe("cardTitle", () => {
  // legacy-port spec-rules-display.test.ts（WinUI SpecRulesTests.ItemInventoryCard_DisplayTitle_hides_base_name）から移した
  it("品目×規格は 品目名　規格名（全角空白）。裏の規格（null）は品目名だけ", () => {
    expect(cardTitle("紅はるか", "規格1")).toBe("紅はるか　規格1");
    expect(cardTitle("紅はるか", null)).toBe("紅はるか");
  });
});

describe("documentHref", () => {
  it("仕入は区分つき、収穫・販売は伝票、棚卸はリンクなし", () => {
    expect(documentHref({ kind: "purchase", documentId: "d1", categoryId: "c1" })).toBe("/purchases/c1/d1");
    expect(documentHref({ kind: "harvest", documentId: "d1", categoryId: "c1" })).toBe("/harvests/d1");
    expect(documentHref({ kind: "sales", documentId: "d1", categoryId: "c1" })).toBe("/sales/d1");
    expect(documentHref({ kind: "stocktake", documentId: null, categoryId: "c1" })).toBeNull();
  });
});

describe("quantityDelta", () => {
  it("WinUI の +0.#;-0.#;0 と単位。丸めて 0 なら符号なしの 0", () => {
    expect(quantityDelta(D(120), "kg")).toBe("+120kg");
    expect(quantityDelta(D("-12.34"), "kg")).toBe("-12.3kg");
    expect(quantityDelta(D("0.25"), "kg")).toBe("+0.3kg");
    expect(quantityDelta(D("-0.25"), "kg")).toBe("-0.3kg");
    expect(quantityDelta(D(0), "kg")).toBe("0kg");
    expect(quantityDelta(D("0.04"), "kg")).toBe("0kg");
    expect(quantityDelta(D("-0.04"), "kg")).toBe("0kg");
  });
});
