import { describe, expect, it } from "vitest";

import { isCompleteDump } from "./complete-dump";

describe("isCompleteDump", () => {
  it("完全な JSON は可", () => {
    expect(isCompleteDump('{"formatVersion":2,"tables":{"units":[{"id":"a"}]}}')).toBe(true);
  });

  it("途中で切れた JSON は不可", () => {
    expect(isCompleteDump('{"formatVersion":2,"tables":{"units":[{"id":"a"}]')).toBe(false);
  });

  it("空は不可", () => {
    expect(isCompleteDump("")).toBe(false);
  });
});
