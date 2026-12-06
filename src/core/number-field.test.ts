// 責務: numberFromField（画面の数値の欄 → 送る数）の単体テスト
import { describe, expect, it } from "vitest";
import { numberFromField } from "@/core/number-field";

describe("numberFromField", () => {
  it.each([
    ["12", 12],
    [" 0 ", 0],
    ["1.5", 1.5],
  ])("%s → %s", (text, n) => expect(numberFromField(text)).toBe(n));

  it.each(["", "  ", "abc", "1,000"])("%j は NaN（0 にしない。検証で誤りにする）", (text) =>
    expect(numberFromField(text)).toBeNaN(),
  );
});
