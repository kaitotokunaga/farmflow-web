// 責務: isNullOrWhiteSpace（Web 版のみ）の結果を固定する
import { describe, expect, it } from "vitest";
import { compareOrdinal, isNullOrWhiteSpace } from "./strings";

describe("isNullOrWhiteSpace", () => {
  it.each([
    [null, true],
    [undefined, true],
    ["", true],
    [" \t\n", true],
    [" a ", false],
  ] as const)("%j", (s, expected) => {
    expect(isNullOrWhiteSpace(s)).toBe(expected);
  });
});

describe("compareOrdinal", () => {
  it("UTF-16 コード単位の順（大文字が小文字より先、ロケールに依らない）", () => {
    expect(["b", "a", "B", "ａ", "あ"].sort(compareOrdinal)).toEqual(["B", "a", "b", "あ", "ａ"]);
    expect(compareOrdinal("x", "x")).toBe(0);
  });
});
