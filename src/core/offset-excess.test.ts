import { describe, expect, it } from "vitest";

import { excessOffsetWarning, wouldExceedOffsets } from "./offset-excess";

describe("wouldExceedOffsets（WinUI PurchaseDetailPage.WouldExceedOffsetsAfterSave の近似）", () => {
  const g = { offsetTotal: 4000, clearingAmount: 10000 };
  it("保存済みの外税 7,000 を外し、新しい明細の合計 0 なら見込み 3,000 < 相殺 4,000 で超える", () => {
    expect(wouldExceedOffsets({ ...g, removedTaxExcluded: 7000, newLineTotal: 0 })).toBe(true);
  });
  it("見込みが相殺と同じ 4,000 なら超えない", () => {
    expect(wouldExceedOffsets({ ...g, removedTaxExcluded: 6000, newLineTotal: 0 })).toBe(false);
  });
  it("新しい明細の合計も見込みに入る", () => {
    expect(wouldExceedOffsets({ ...g, removedTaxExcluded: 7000, newLineTotal: 1000 })).toBe(false);
  });
  it("新しい側は内税の明細も入る: 外税 5,000 + 内税 3,000（清算額 8,000）・相殺 7,000・外税を 2,000 に下げる → 超えない", () => {
    expect(
      wouldExceedOffsets({
        offsetTotal: 7000,
        clearingAmount: 8000,
        removedTaxExcluded: 5000,
        newLineTotal: 2000 + 3000,
      }),
    ).toBe(false);
  });
  it("相殺が 0 なら見込みが負でも超えない", () => {
    expect(wouldExceedOffsets({ offsetTotal: 0, clearingAmount: 0, removedTaxExcluded: 500, newLineTotal: 0 })).toBe(
      false,
    );
  });
});

describe("excessOffsetWarning（仕入の保存は いま超えている か 見込みで超える、削除は いま超えている だけ）", () => {
  const guard = { offsetTotal: 4000, clearingAmount: 10000, capacity: 3000 };
  it("いま既に超えている（相殺 4,000 > 枠 3,000）なら削除でも保存でも出す", () => {
    expect(excessOffsetWarning(guard)).toBe(true);
    expect(excessOffsetWarning(guard, { removedTaxExcluded: 0, newLineTotal: 0 })).toBe(true);
  });
  it("枠に収まっていれば削除では出さない（見込みの式は使わない）", () => {
    expect(excessOffsetWarning({ ...guard, capacity: 10000 })).toBe(false);
  });
  it("枠に収まっていても、保存の見込みで超えるなら出す", () => {
    expect(excessOffsetWarning({ ...guard, capacity: 10000 }, { removedTaxExcluded: 7000, newLineTotal: 0 })).toBe(
      true,
    );
    expect(excessOffsetWarning({ ...guard, capacity: 10000 }, { removedTaxExcluded: 6000, newLineTotal: 0 })).toBe(
      false,
    );
  });
  it("相殺が無ければ（null）出さない", () => {
    expect(excessOffsetWarning(null, { removedTaxExcluded: 7000, newLineTotal: 0 })).toBe(false);
  });
});
