// 責務: マスタ共通の入力（名前・停止・並べ替え・名前の絞り込み）の単体テスト
import { describe, expect, it } from "vitest";

import { matchesName, MasterName, ReorderInput, SetSuspendedInput } from "./master-input";

const ID1 = "11111111-1111-4111-8111-111111111111";
const ID2 = "22222222-2222-4222-8222-222222222222";

describe("MasterName", () => {
  it("前後の空白を削る", () => expect(MasterName.parse("  kg  ")).toBe("kg"));
  it("空白だけは「名称を入力してください」", () => {
    const r = MasterName.safeParse("   ");
    expect(!r.success && r.error.issues[0].message).toBe("名称を入力してください");
  });
});

describe("SetSuspendedInput", () => {
  it("id・version・isSuspended を受ける", () =>
    expect(SetSuspendedInput.parse({ id: ID1, version: 1, isSuspended: true })).toEqual({
      id: ID1,
      version: 1,
      isSuspended: true,
    }));
  it("WinUI 版の固定 ID（RFC の版・変種に合わない形）も受ける", () =>
    expect(
      SetSuspendedInput.safeParse({ id: "11111111-1111-1111-1111-111111111101", version: 1, isSuspended: true })
        .success,
    ).toBe(true));
  it("version 0 は拒む", () =>
    expect(SetSuspendedInput.safeParse({ id: ID1, version: 0, isSuspended: true }).success).toBe(false));
});

describe("ReorderInput", () => {
  it("並びを受ける", () => expect(ReorderInput.parse([ID1, ID2])).toEqual([ID1, ID2]));
  it("同じ行が 2 回あれば拒む", () => {
    const r = ReorderInput.safeParse([ID1, ID1]);
    expect(!r.success && r.error.issues[0].message).toBe("並びに同じ行が 2 回あります");
  });
  it("ID の形でないものは拒む", () => expect(ReorderInput.safeParse(["abc"]).success).toBe(false));
  it("空は拒む", () => expect(ReorderInput.safeParse([]).success).toBe(false));
});

describe("matchesName", () => {
  it("全角半角と大文字小文字をそろえて部分一致", () => expect(matchesName("ｋｇ", "KG")).toBe(true));
  it("空白だけの検索はすべて通す", () => expect(matchesName("袋", " ")).toBe(true));
  it("含まなければ false", () => expect(matchesName("本", "袋")).toBe(false));
});
