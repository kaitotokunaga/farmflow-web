import { describe, expect, it } from "vitest";

import { wouldExceedOffsets } from "./offset-excess";

describe("wouldExceedOffsets（WinUI PurchaseDetail WouldExceedOffsetsAfterSave の近似）", () => {
  const g = { offsetTotal: 4000, clearingAmount: 10000 };
  it("外税を 7,000 減らすと清算額の見込み 3,000 < 相殺 4,000 で超える", () => {
    expect(wouldExceedOffsets({ ...g, removedTaxExcluded: 7000, addedTaxExcluded: 0 })).toBe(true);
  });
  it("見込みが相殺と同じ 4,000 なら超えない", () => {
    expect(wouldExceedOffsets({ ...g, removedTaxExcluded: 6000, addedTaxExcluded: 0 })).toBe(false);
  });
  it("足した外税も見込みに入る", () => {
    expect(wouldExceedOffsets({ ...g, removedTaxExcluded: 7000, addedTaxExcluded: 1000 })).toBe(false);
  });
});
