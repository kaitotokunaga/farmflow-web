import { describe, expect, it } from "vitest";
import { dateOnly } from "@/core/date-only";
import { needsRenumber } from "./document-number-rules";

describe("DocumentNumberingTests", () => {
  it.each([
    ["P-202608-003", 2026, 8, 20, false],
    ["P-202608-003", 2026, 9, 5, true],
    ["P-202608-003", 2025, 8, 5, true],
    ["", 2026, 9, 5, false],
    ["手書き番号", 2026, 9, 5, false],
  ] as const)("NeedsRenumber_only_when_year_month_differs(%s, %i, %i, %i)", (number, year, month, day, expected) => {
    expect(needsRenumber(number, dateOnly(year, month, day))).toBe(expected);
  });
});
