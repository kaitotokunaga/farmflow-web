// 責務: isNullOrWhiteSpace（Web 版のみ）の結果を固定する
import { describe, expect, it } from "vitest";
import { isNullOrWhiteSpace } from "./strings";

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
