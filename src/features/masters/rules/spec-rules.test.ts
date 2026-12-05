// 責務: 規格の規則のテスト（legacy spec-rules.test.ts の EnsureBaseSpec / EnsureVisibleSpecIfUsesSpecs の期待値）
import { describe, expect, it } from "vitest";

import { BASE_SPEC_NAME, DEFAULT_VISIBLE_SPEC_NAME, planVisibleSpec } from "./spec-rules";

const base = { purchaseUnitPrice: 80, salesUnitPrice: 120 };

describe("planVisibleSpec", () => {
  it("定数は WinUI 版と同じ", () => {
    expect(BASE_SPEC_NAME).toBe("__BASE__");
    expect(DEFAULT_VISIBLE_SPEC_NAME).toBe("規格1");
  });

  it("規格 ON・見える規格 0 件なら「規格1」。単価はベースから写し、並び順は 1", () => {
    expect(planVisibleSpec([{ isBase: true, sortOrder: 0 }], base, true)).toEqual({
      name: "規格1",
      purchaseUnitPrice: 80,
      salesUnitPrice: 120,
      sortOrder: 1,
    });
  });

  it("ベースの並び順が大きければ max + 1", () => {
    expect(planVisibleSpec([{ isBase: true, sortOrder: 4 }], base, true)?.sortOrder).toBe(5);
  });

  it("見える規格があれば作らない（停止中でも。2 回目は null）", () => {
    expect(
      planVisibleSpec(
        [
          { isBase: true, sortOrder: 0 },
          { isBase: false, sortOrder: 1 },
        ],
        base,
        true,
      ),
    ).toBeNull();
  });

  it("規格 OFF なら作らない", () => {
    expect(planVisibleSpec([{ isBase: true, sortOrder: 0 }], base, false)).toBeNull();
  });
});
