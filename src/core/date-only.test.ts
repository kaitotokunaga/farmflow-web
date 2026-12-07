// 責務: date-only.ts のテスト（Web 版のみ）
import { describe, expect, it } from "vitest";
import { addDays, addMonths, dateOnly, dayOfWeek, formatDateSlash, todayJst, toYearMonth } from "./date-only";

describe("date-only", () => {
  it("addMonths は月末に寄せる", () => {
    expect(addMonths("2026-01-31", 1)).toBe("2026-02-28");
    expect(addMonths("2028-01-31", 1)).toBe("2028-02-29");
    expect(addMonths("2026-01-15", -2)).toBe("2025-11-15");
  });
  it("formatDateSlash は yyyy/MM/dd（ADR 014）", () => {
    expect(formatDateSlash("2026-08-01")).toBe("2026/08/01");
    expect(formatDateSlash("0001-01-01")).toBe("0001/01/01");
  });
  it("addDays", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
  });
  it("dayOfWeek は 0=日曜", () => {
    expect(dayOfWeek("2026-12-04")).toBe(5);
    expect(dayOfWeek("2026-12-06")).toBe(0);
  });
  it("toYearMonth / dateOnly", () => {
    expect(toYearMonth("2026-08-01")).toBe("202608");
    expect(dateOnly(2026, 8, 5)).toBe("2026-08-05");
    expect(dateOnly(1, 1, 1)).toBe("0001-01-01");
  });
});

describe("todayJst", () => {
  it("JST の 0 時で日付が変わる", () => {
    expect(todayJst(new Date("2026-12-05T15:00:00Z"))).toBe("2026-12-06");
    expect(todayJst(new Date("2026-12-05T14:59:59Z"))).toBe("2026-12-05");
  });
});
