// 責務: 請求書／支払明細書の明細マージ規則の結果を固定する。WinUI 版 SettlementPrintMergeTests（FarmFlow.Domain.Tests）の移植
import { describe, expect, it } from "vitest";
import { Decimal } from "@/core/decimal";
import { UnitPriceTaxMode } from "../enums/domain-enums";
import { createItemCategory } from "../entities/masters";
import { EMPTY_GUID } from "../system-partners";
import {
  canMergeSameItem,
  defaultShowSpec,
  mergedItemText,
  newestDate,
  unitPriceFromTotals,
} from "./settlement-print-merge-service";

let seq = 0;
const newId = () => `bbbbbbbb-0000-0000-0000-${String(++seq).padStart(12, "0")}`;

describe("SettlementPrintMergeTests", () => {
  it("Unit_price_is_total_divided_by_quantity", () => {
    expect(unitPriceFromTotals(Decimal.parse("10.5"), 1050)).toBe(100);
    expect(unitPriceFromTotals(Decimal.ZERO, 100)).toBe(0);
  });

  it("Merge_requires_same_item_and_tax_mode_spec_may_differ", () => {
    const item = newId();
    expect(canMergeSameItem(item, UnitPriceTaxMode.Exclusive, item, UnitPriceTaxMode.Exclusive)).toBe(true);
    expect(canMergeSameItem(item, UnitPriceTaxMode.Exclusive, newId(), UnitPriceTaxMode.Exclusive)).toBe(false);
    expect(canMergeSameItem(item, UnitPriceTaxMode.Exclusive, item, UnitPriceTaxMode.Inclusive)).toBe(false);
    expect(canMergeSameItem(EMPTY_GUID, UnitPriceTaxMode.Exclusive, EMPTY_GUID, UnitPriceTaxMode.Exclusive)).toBe(
      false,
    );
  });

  it("Newest_date_is_max_of_members", () => {
    expect(newestDate(["2026-08-01", "2026-08-20", "2026-08-10"])).toBe("2026-08-20");
  });

  it("Default_show_spec_follows_category_print_flag", () => {
    expect(defaultShowSpec(null)).toBe(true);
    expect(defaultShowSpec(createItemCategory({ usesSpecs: true, printSpecOnDocuments: true }))).toBe(true);
    expect(defaultShowSpec(createItemCategory({ usesSpecs: true, printSpecOnDocuments: false }))).toBe(false);
    expect(defaultShowSpec(createItemCategory({ usesSpecs: false, printSpecOnDocuments: true }))).toBe(false);
  });

  it("Merged_item_text_uses_display_name_and_optional_specs", () => {
    expect(mergedItemText("紅はるか", ["2L", "L"], false)).toBe("紅はるか");
    expect(mergedItemText("紅はるか", ["2L", "L"], true)).toBe("紅はるか：2L、紅はるか：L");
  });
});
