// 責務: 行の ID の入力検証の結果を固定する
import { describe, expect, it } from "vitest";
import { z } from "zod";

import { Id, requiredId } from "./id";

describe("Id", () => {
  it("UUID を受ける", () => expect(Id.safeParse("11111111-1111-4111-8111-111111111111").success).toBe(true));
  it("WinUI 版の固定 ID（RFC の版・変種に合わない形）も受ける", () =>
    expect(Id.safeParse("11111111-1111-1111-1111-111111111101").success).toBe(true));
  it("ID の形でないものは拒む", () => expect(Id.safeParse("abc").success).toBe(false));
  it("空文字は拒む", () => expect(Id.safeParse("").success).toBe(false));
  it("大文字の 16 進は小文字にして返す（DB の uuid と同じ形）", () =>
    expect(Id.parse("ABCDEF01-2345-6789-ABCD-EF0123456789")).toBe("abcdef01-2345-6789-abcd-ef0123456789"));
  it("小文字はそのまま", () =>
    expect(Id.parse("abcdef01-2345-6789-abcd-ef0123456789")).toBe("abcdef01-2345-6789-abcd-ef0123456789"));
  it("optional・配列でも小文字にする", () => {
    expect(Id.optional().parse(undefined)).toBeUndefined();
    expect(z.array(Id).parse(["ABCDEF01-2345-6789-ABCD-EF0123456789"])).toEqual([
      "abcdef01-2345-6789-abcd-ef0123456789",
    ]);
  });
});

describe("requiredId", () => {
  it("空は指定の文言で拒む", () => {
    const r = requiredId("選んでください").safeParse("");
    expect(!r.success && r.error.issues[0].message).toBe("選んでください");
  });
  it("形の悪い文字列も指定の文言で拒む", () => {
    const r = requiredId("選んでください").safeParse("abc");
    expect(!r.success && r.error.issues[0].message).toBe("選んでください");
  });
  it("大文字の 16 進は小文字にして返す", () =>
    expect(requiredId("選んでください").parse("ABCDEF01-2345-6789-ABCD-EF0123456789")).toBe(
      "abcdef01-2345-6789-abcd-ef0123456789",
    ));
});
