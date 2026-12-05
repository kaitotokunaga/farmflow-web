// 責務: 仕入取引の区分スコープ判定を固定する。Web 版のみの検査（WinUI 版 PurchaseDocumentRules に直接のテストはない）
import { describe, expect, it } from "vitest";
import { Decimal } from "@/core/decimal";
import { EMPTY_GUID } from "../system-partners";
import { TestCatalog, purchase, sequentialIds, standardLine } from "../testing/test-catalog";
import { containsCategory, matchesAnyCategory, resolvePrimaryCategoryId } from "./purchase-document-rules";

const newId = sequentialIds("00000000-0000-4000-8000-2");

describe("PurchaseDocumentRules", () => {
  const store = TestCatalog.create();
  const doc = purchase(
    newId,
    "2026-08-01",
    TestCatalog.SupplierId,
    "P-202608-001",
    standardLine(newId, TestCatalog.PotatoSpecId, TestCatalog.SupplierId, Decimal.fromInt(1), 100, 100),
  );
  const category = store.findItem(TestCatalog.PotatoItemId)?.categoryId ?? "";

  it("containsCategory", () => {
    expect(containsCategory(store, doc, EMPTY_GUID)).toBe(true);
    expect(containsCategory(store, doc, category)).toBe(true);
    expect(containsCategory(store, doc, TestCatalog.WeightCategoryId)).toBe(false);
  });

  it("matchesAnyCategory_null_is_all_empty_is_none", () => {
    expect(matchesAnyCategory(store, doc, null)).toBe(true);
    expect(matchesAnyCategory(store, doc, [])).toBe(false);
    expect(matchesAnyCategory(store, doc, [TestCatalog.WeightCategoryId, category])).toBe(true);
  });

  it("resolvePrimaryCategoryId", () => {
    expect(resolvePrimaryCategoryId(store, doc)).toBe(category);
    expect(resolvePrimaryCategoryId(store, purchase(newId, "2026-08-01", TestCatalog.SupplierId, "P-1"))).toBeNull();
  });
});
