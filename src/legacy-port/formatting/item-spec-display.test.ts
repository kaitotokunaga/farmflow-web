// 責務: 「品目：規格」表示を固定する。WinUI 版 SpecRulesTests.ItemSpecDisplay_hides_base_even_when_showSpec（FarmFlow.Domain.Tests）の移植と、C# ソースの分岐の検査
import { describe, expect, it } from "vitest";
import { SPEC_BASE_NAME, createItem, createSpec } from "../entities/masters";
import { format, formatPartnerAndSpec } from "./item-spec-display";

const item = createItem({ name: "紅はるか" });
const baseSpec = createSpec({ name: SPEC_BASE_NAME, isBase: true });
const visible = createSpec({ name: "規格1", isBase: false });

describe("SpecRulesTests", () => {
  it("ItemSpecDisplay_hides_base_even_when_showSpec", () => {
    expect(format(item, baseSpec, true)).toBe("紅はるか");
    expect(format(item.name, SPEC_BASE_NAME, true)).toBe("紅はるか");
    expect(format(item, visible, true)).toBe("紅はるか：規格1");
    expect(formatPartnerAndSpec("仕入先A", baseSpec)).toBe("仕入先A");
    expect(formatPartnerAndSpec("仕入先A", visible)).toBe("仕入先A：規格1");
  });
});

describe("ItemSpecDisplay", () => {
  it("Item/Spec 版: null・showSpec false", () => {
    expect(format(null, null)).toBe("—");
    expect(format(null, visible)).toBe("規格1");
    expect(format(null, createSpec({ name: " " }))).toBe("—");
    expect(format(item, null)).toBe("紅はるか");
    expect(format(item, visible)).toBe("紅はるか：規格1");
    expect(format(item, visible, false)).toBe("紅はるか");
  });

  it("文字列版: 空白・null・showSpec false", () => {
    expect(format(null, null)).toBe("—");
    expect(format("  ", "規格1")).toBe("規格1");
    expect(format("  ", " ")).toBe("—");
    expect(format("紅はるか", null)).toBe("紅はるか");
    expect(format("紅はるか", "規格1")).toBe("紅はるか：規格1");
    expect(format("紅はるか", "規格1", false)).toBe("紅はるか");
    expect(format(null, "規格1", false)).toBe("—");
  });

  it("FormatPartnerAndSpec: 仕入先なし・規格なし・規格名が空白", () => {
    expect(formatPartnerAndSpec(null, visible)).toBe("（仕入先なし）：規格1");
    expect(formatPartnerAndSpec(" ", null)).toBe("（仕入先なし）");
    expect(formatPartnerAndSpec("仕入先A", createSpec({ name: " " }))).toBe("仕入先A");
  });
});
