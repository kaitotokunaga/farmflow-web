// 責務: 行の ID の入力検証の結果を固定する
import { describe, expect, it } from "vitest";

import { Id, requiredId } from "./id";

describe("Id", () => {
  it("UUID を受ける", () => expect(Id.safeParse("11111111-1111-4111-8111-111111111111").success).toBe(true));
  it("WinUI 版の固定 ID（RFC の版・変種に合わない形）も受ける", () =>
    expect(Id.safeParse("11111111-1111-1111-1111-111111111101").success).toBe(true));
  it("ID の形でないものは拒む", () => expect(Id.safeParse("abc").success).toBe(false));
});

describe("requiredId", () => {
  it("空は指定の文言で拒む", () => {
    const r = requiredId("選んでください").safeParse("");
    expect(!r.success && r.error.issues[0].message).toBe("選んでください");
  });
});
