// 責務: 一覧明細サマリの表示を固定する。WinUI 版 DocumentLineDetailDisplayTests（FarmFlow.Domain.Tests）の移植
import { describe, expect, it } from "vitest";
import { Decimal } from "@/core/decimal";
import { createLineAuxiliaryQuantity, createPurchaseLine } from "../entities/documents";
import {
  formatHarvestLine,
  formatPurchaseLine,
  formatPurchaseLines,
  formatSalesLine,
  formatSalesLines,
} from "./document-line-detail-display";

const d = Decimal.parse;
const aux = (nameSnapshot: string, quantity: number, unitNameSnapshot: string) =>
  createLineAuxiliaryQuantity({ nameSnapshot, quantity: Decimal.fromInt(quantity), unitNameSnapshot });

describe("DocumentLineDetailDisplayTests", () => {
  it("FormatPurchaseLine_puts_quantity_on_caption", () => {
    const part = formatPurchaseLine("紅はるか", d("10"), "kg");
    expect(part.title).toBe("紅はるか");
    expect(part.caption).toBe("10kg");
    expect(formatPurchaseLine("紅はるか", d("10.5"), "kg").caption).toBe("10.5kg");
  });

  it("FormatSalesLine_puts_party_and_item_on_title", () => {
    const missing = formatSalesLine(null, "紅はるか", d("5"), "kg");
    expect(missing.title).toBe("- 紅はるか");
    expect(missing.caption).toBe("5kg");
    const named = formatSalesLine("仕入先A", "紅はるか", d("5"), "kg");
    expect(named.title).toBe("仕入先A 紅はるか");
    expect(named.caption).toBe("5kg");
  });

  it("FormatPurchaseLine_appends_auxiliary_on_caption", () => {
    const list = [aux("パレット", 12, "枚"), aux("箱", 80, "個"), aux("空", 0, "個")];
    const withAux = formatPurchaseLine("紅はるか", d("10"), "kg", list);
    expect(withAux.title).toBe("紅はるか");
    expect(withAux.caption).toBe("10kg（パレット 12枚、箱 80個）");
    expect(formatPurchaseLine("紅はるか", d("10"), "kg", []).caption).toBe("10kg");
  });

  it("FormatSalesLine_appends_auxiliary_on_caption", () => {
    const part = formatSalesLine("仕入先A", "紅はるか", d("5"), "kg", [aux("パレット", 2, "枚")]);
    expect(part.title).toBe("仕入先A 紅はるか");
    expect(part.caption).toBe("5kg（パレット 2枚）");
  });

  it("FormatPurchaseLine_weight_settlement_caption_has_gross_and_settlement", () => {
    const line = createPurchaseLine({
      grossQuantity: d("40"),
      quantity: d("38"),
      auxiliaries: [aux("パレット", 12, "枚")],
    });
    const part = formatPurchaseLine("紅はるか", line, "kg", true);
    expect(part.title).toBe("紅はるか");
    expect(part.caption).toBe("総重量 40kg／清算重量 38kg（パレット 12枚）");
  });

  it("FormatPurchaseLine_weight_unconfirmed_uses_unconfirmed_label", () => {
    const line = createPurchaseLine({ grossQuantity: d("40"), quantity: d("0") });
    const part = formatPurchaseLine("紅はるか", line, "kg", true);
    expect(part.title).toBe("紅はるか");
    expect(part.caption).toBe("総重量 40kg／清算重量 未確定");
  });

  it("FormatPurchaseLine_harvest_keeps_quantity_on_caption", () => {
    const line = createPurchaseLine({ grossQuantity: d("40"), quantity: d("10") });
    const part = formatPurchaseLine("紅はるか", line, "kg", false);
    expect(part.title).toBe("紅はるか");
    expect(part.caption).toBe("10kg");
  });

  it("FormatHarvestLine_puts_category_left_of_item_with_space", () => {
    const missing = formatHarvestLine(null, "紅はるか：2L", d("10"), "kg");
    expect(missing.title).toBe("- 紅はるか：2L");
    expect(missing.caption).toBe("10kg");
    expect(formatHarvestLine("さつまいも", "紅はるか：2L", d("10"), "kg").title).toBe("さつまいも 紅はるか：2L");
    const withAux = formatHarvestLine("さつまいも", "紅はるか", d("10"), "kg", [aux("パレット", 12, "枚")]);
    expect(withAux.caption).toBe("10kg（パレット 12枚）");
  });

  it("FormatPurchaseLines_joins_title_and_caption", () => {
    const text = formatPurchaseLines([
      { itemLabel: "紅はるか", quantity: d("10"), unitSymbol: "kg" },
      { itemLabel: "規格1", quantity: d("2.5"), unitSymbol: "箱" },
    ]);
    expect(text).toBe("紅はるか\n10kg\n規格1\n2.5箱");
  });

  it("FormatSalesLines_joins_title_and_caption", () => {
    const text = formatSalesLines([
      { supplierName: "仕入先A", itemLabel: "紅はるか", quantity: d("10"), unitSymbol: "kg" },
      { supplierName: null, itemLabel: "規格1", quantity: d("1"), unitSymbol: "箱" },
    ]);
    expect(text).toBe("仕入先A 紅はるか\n10kg\n- 規格1\n1箱");
  });
});
