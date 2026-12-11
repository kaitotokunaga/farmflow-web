import { describe, expect, it } from "vitest";
import { Decimal } from "@/core/decimal";
import {
  adjustmentSummary,
  auxDeltaText,
  breakdownLabel,
  documentSummary,
  quantityDelta,
  quantityLine,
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
    ).toBe("1250kg（パレット 12枚、箱 80個）");
    expect(quantityLine(D(300), "kg", [{ name: "箱", unitName: "個", quantity: D(0) }])).toBe("300kg");
    expect(quantityLine(D(0), "kg", [{ name: "箱", unitName: "個", quantity: D(2) }])).toBe("0kg（箱 2個）");
    expect(quantityLine(D("12.3456"), "kg", [])).toBe("12.346kg");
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
});

describe("breakdownLabel", () => {
  it("品目単位は仕入先と規格、品目×規格は仕入先", () => {
    expect(breakdownLabel("item", { partnerName: "仕入先A", split: true, specName: "2L" })).toBe("仕入先A：2L");
    expect(breakdownLabel("item", { partnerName: null, split: true, specName: "2L" })).toBe("仕入先なし：2L");
    expect(breakdownLabel("item", { partnerName: null, split: false, specName: "2L" })).toBe("2L");
    expect(breakdownLabel("item", { partnerName: "仕入先A", split: true, specName: null })).toBe("仕入先A");
    expect(breakdownLabel("spec", { partnerName: "仕入先A", split: true, specName: "2L" })).toBe("仕入先A");
    expect(breakdownLabel("spec", { partnerName: null, split: true, specName: "2L" })).toBe("仕入先なし");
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
