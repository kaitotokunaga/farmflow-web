// 責務: 一覧・コンボの並びを固定する。Web 版のみ（C# に ListOrder のテストクラスがないため、ソースの動作から作る）
import { describe, expect, it } from "vitest";
import { createItem, createPartner } from "../entities/masters";
import { bySortThenName, items, partners } from "./list-order";

describe("ListOrder", () => {
  it("BySortThenName: 並び順の昇順、同じなら名前順（ja-JP）で、元の配列は変えない", () => {
    const source = [
      createItem({ name: "さ", sortOrder: 2 }),
      createItem({ name: "い", sortOrder: 1 }),
      createItem({ name: "あ", sortOrder: 1 }),
    ];
    expect(items(source).map((i) => i.name)).toEqual(["あ", "い", "さ"]);
    expect(source.map((i) => i.name)).toEqual(["さ", "い", "あ"]);
    expect(
      bySortThenName(
        [3, 1, 2],
        (n) => n,
        () => "",
      ).join(),
    ).toBe("1,2,3");
  });

  it("ByCreatedDesc: 登録日時の降順、同じなら名前順", () => {
    const old = new Date("2026-01-01T00:00:00Z");
    const recent = new Date("2026-02-01T00:00:00Z");
    const list = partners([
      createPartner({ name: "い", createdAt: old }),
      createPartner({ name: "う", createdAt: recent }),
      createPartner({ name: "あ", createdAt: recent }),
    ]);
    expect(list.map((p) => p.name)).toEqual(["あ", "う", "い"]);
  });
});
