// 責務: 離れる前の確認で「捕まえるクリックか」の判定を固定する（F-050）
import { describe, expect, it } from "vitest";

import { shouldGuardClick } from "./leave-guard-click";

const current = "http://localhost:8787/sales/abc?list=page%3D2";
const left = { button: 0, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false };
const link = (href: string, extra: Partial<{ target: string; download: boolean }> = {}) => ({
  href,
  target: "",
  download: false,
  ...extra,
});

describe("shouldGuardClick", () => {
  it("同じオリジンの別の URL は行き先（パス＋クエリ）", () => {
    expect(shouldGuardClick(left, link("http://localhost:8787/purchases/x?list=a"), current)).toBe(
      "/purchases/x?list=a",
    );
    expect(shouldGuardClick(left, link("/home"), current)).toBe("/home");
    expect(shouldGuardClick(left, link("/sales/abc"), current)).toBe("/sales/abc");
  });

  it.each([
    ["中ボタン", { ...left, button: 1 }],
    ["右ボタン", { ...left, button: 2 }],
    ["Ctrl", { ...left, ctrlKey: true }],
    ["Meta", { ...left, metaKey: true }],
    ["Shift", { ...left, shiftKey: true }],
    ["Alt", { ...left, altKey: true }],
  ])("左クリック以外・修飾キーつきは止めない（%s）", (_, e) => {
    expect(shouldGuardClick(e, link("/home"), current)).toBeNull();
  });

  it("別のオリジンは止めない", () => {
    expect(shouldGuardClick(left, link("https://example.com/home"), current)).toBeNull();
  });

  it("_blank と download は止めない", () => {
    expect(shouldGuardClick(left, link("/home", { target: "_blank" }), current)).toBeNull();
    expect(shouldGuardClick(left, link("/home", { download: true }), current)).toBeNull();
  });

  it("今と同じ URL（# だけ違うものも）は止めない", () => {
    expect(shouldGuardClick(left, link("/sales/abc?list=page%3D2"), current)).toBeNull();
    expect(shouldGuardClick(left, link("/sales/abc?list=page%3D2#lines"), current)).toBeNull();
  });
});
