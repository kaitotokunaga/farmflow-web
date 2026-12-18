// 責務: 請求書／支払明細書の明細マージ規則の結果を固定する。WinUI 版 SettlementPrintMergeTests（FarmFlow.Domain.Tests）の移植
// 2026-12-18 マージ行の 4 件（単価・日付・規格表示の既定・品目の文字）は src/features/settlements/rules/print-merge.test.ts・version-content.test.ts へ移して消した。マージできる条件は印刷 B の画面の規則なので残す
import { describe, expect, it } from "vitest";
import { UnitPriceTaxMode } from "../enums/domain-enums";
import { EMPTY_GUID } from "../system-partners";
import { canMergeSameItem } from "./settlement-print-merge-service";

let seq = 0;
const newId = () => `bbbbbbbb-0000-0000-0000-${String(++seq).padStart(12, "0")}`;

describe("SettlementPrintMergeTests", () => {
  it("Merge_requires_same_item_and_tax_mode_spec_may_differ", () => {
    const item = newId();
    expect(canMergeSameItem(item, UnitPriceTaxMode.Exclusive, item, UnitPriceTaxMode.Exclusive)).toBe(true);
    expect(canMergeSameItem(item, UnitPriceTaxMode.Exclusive, newId(), UnitPriceTaxMode.Exclusive)).toBe(false);
    expect(canMergeSameItem(item, UnitPriceTaxMode.Exclusive, item, UnitPriceTaxMode.Inclusive)).toBe(false);
    expect(canMergeSameItem(EMPTY_GUID, UnitPriceTaxMode.Exclusive, EMPTY_GUID, UnitPriceTaxMode.Exclusive)).toBe(
      false,
    );
  });
});
