// 責務: 伝票番号の形式・年月ずれの再採番判定を固定する。WinUI 版 DocumentNumberingTests（NeedsRenumber）の期待値の移し先
import { describe, expect, it } from "vitest";
import { formatDocumentNumber, needsRenumber, periodOf } from "./document-number";

describe("formatDocumentNumber", () => {
  it("P-yyyyMM-連番（3 桁埋め、超えたらそのまま）", () => {
    expect(formatDocumentNumber("P", "2026-12-06", 1)).toBe("P-202612-001");
    expect(formatDocumentNumber("P", "2026-12-06", 1000)).toBe("P-202612-1000");
    expect(formatDocumentNumber("H", "2026-12-07", 1)).toBe("H-202612-001");
  });
});

describe("periodOf", () => {
  it("yyyyMM", () => expect(periodOf("2026-08-20")).toBe("202608"));
});

describe("needsRenumber", () => {
  it.each([
    ["P-202608-003", "2026-08-20", false],
    ["P-202608-003", "2026-09-05", true],
    ["P-202608-003", "2025-08-05", true],
    ["", "2026-09-05", false],
    [null, "2026-09-05", false],
    ["H-202608-003", "2026-09-05", true],
    ["H-202608-003", "2026-08-31", false],
    ["手書き番号", "2026-09-05", false],
  ] as const)("年月が違うときだけ再採番（%s, %s）", (number, date, expected) => {
    expect(needsRenumber(number, date)).toBe(expected);
  });
});

describe("販売の伝票番号", () => {
  it("S-yyyyMM-連番（P と同じ桁）", () => {
    expect(formatDocumentNumber("S", "2026-08-01", 2)).toBe("S-202608-002");
  });
});
