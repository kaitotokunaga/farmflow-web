// 責務: 在庫カードの表示名で基本規格を隠すことを固定する。WinUI 版 SpecRulesTests の DisplayTitle の 1 件（FarmFlow.Domain.Tests/SpecRulesTests.cs）。同クラスの残りは spec-rules.test.ts
import { describe, expect, it } from "vitest";
import { SPEC_BASE_NAME } from "../entities/masters";
import { createItemInventoryCard, itemInventoryCardDisplayTitle } from "../models/read-models";

describe("SpecRulesTests", () => {
  it("ItemInventoryCard_DisplayTitle_hides_base_name", () => {
    const hidden = createItemInventoryCard({ itemName: "紅はるか", specName: SPEC_BASE_NAME });
    const visible = createItemInventoryCard({ itemName: "紅はるか", specName: "規格1" });

    expect(itemInventoryCardDisplayTitle(hidden)).toBe("紅はるか");
    expect(itemInventoryCardDisplayTitle(visible)).toBe("紅はるか　規格1");
  });
});
