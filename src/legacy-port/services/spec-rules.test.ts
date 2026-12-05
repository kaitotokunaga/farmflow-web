import { describe, expect, it } from "vitest";
import {
  SPEC_BASE_NAME,
  SPEC_DEFAULT_VISIBLE_NAME,
  createItem,
  createItemCategory,
  createSpec,
} from "../entities/masters";
import { InMemoryAppDataStore } from "../store/in-memory-app-data-store";
import { sequentialIds } from "../testing/test-catalog";
import type { Spec } from "../entities/masters";
import {
  ensureBaseSpec,
  ensureVisibleSpecIfUsesSpecs,
  isLineCandidate,
  isSelectable,
  isVisible,
  lineComboSpecs,
  visibleSpecs,
} from "./spec-rules";

const counter = () => {
  let i = 0;
  return () => `id-${++i}`;
};

describe("SpecRulesTests", () => {
  it("EnsureBaseSpec_creates_hidden_base_once", () => {
    const specs: Spec[] = [];
    const newId = counter();
    const first = ensureBaseSpec("item-1", specs, newId);
    const second = ensureBaseSpec("item-1", specs, newId);

    expect(second).toBe(first);
    expect(specs).toHaveLength(1);
    expect(first.isBase).toBe(true);
    expect(first.name).toBe(SPEC_BASE_NAME);
    expect(isVisible(first)).toBe(false);
    expect(isSelectable(first)).toBe(false);
  });

  it("EnsureVisibleSpecIfUsesSpecs_creates_規格1_from_base_price_when_none", () => {
    const specs: Spec[] = [];
    const newId = counter();
    const baseSpec = ensureBaseSpec("item-1", specs, newId);
    baseSpec.purchaseUnitPrice = 80;
    baseSpec.salesUnitPrice = 120;

    const created = ensureVisibleSpecIfUsesSpecs("item-1", true, specs, newId);

    expect(created).not.toBeNull();
    expect(created!.name).toBe(SPEC_DEFAULT_VISIBLE_NAME);
    expect(created!.isBase).toBe(false);
    expect(created!.purchaseUnitPrice).toBe(80);
    expect(created!.salesUnitPrice).toBe(120);
    expect(ensureVisibleSpecIfUsesSpecs("item-1", true, specs, newId)).toBeNull();
    expect(specs).toHaveLength(2);
  });

  it("EnsureVisibleSpecIfUsesSpecs_does_nothing_when_off", () => {
    const specs: Spec[] = [];
    ensureBaseSpec("item-1", specs, counter());

    expect(ensureVisibleSpecIfUsesSpecs("item-1", false, specs, counter())).toBeNull();
    expect(visibleSpecs(specs)).toEqual([]);
  });

  it("LineComboSpecs_excludes_base_when_uses_specs", () => {
    const baseSpec = createSpec({ id: "b", itemId: "item-1", name: SPEC_BASE_NAME, isBase: true });
    const visible = createSpec({ id: "v", itemId: "item-1", name: "規格1", isBase: false });
    const specs = [baseSpec, visible];

    expect(lineComboSpecs(specs, "item-1", true)).toEqual([visible]);
    expect(lineComboSpecs(specs, "item-1", false)).toEqual([baseSpec]);
    expect(isLineCandidate(baseSpec, true)).toBe(false);
  });

  it("UpsertItem_always_has_base_and_toggle_keeps_base_price", () => {
    const newId = sequentialIds();
    const store = new InMemoryAppDataStore({ today: "2026-08-01", now: new Date(0), newId });
    for (const table of ["itemCategories", "items", "specs"] as const) store.load(table, [], { kind: "all" });
    const categoryId = newId();
    const itemId = newId();
    store.upsertItemCategory(createItemCategory({ id: categoryId, name: "資材", usesSpecs: false }));
    store.upsertItem(createItem({ id: itemId, name: "袋", categoryId }));

    const bases = store.specs.filter((s) => s.itemId === itemId && s.isBase);
    expect(bases).toHaveLength(1);
    const baseSpec = bases[0]!;
    expect(baseSpec.name).toBe(SPEC_BASE_NAME);
    expect(visibleSpecs(store.specs.filter((s) => s.itemId === itemId))).toEqual([]);

    baseSpec.purchaseUnitPrice = 100;
    store.upsertSpec(baseSpec);

    const category = store.findItemCategory(categoryId)!;
    category.usesSpecs = true;
    store.upsertItemCategory(category);

    const visible = visibleSpecs(store.specs.filter((s) => s.itemId === itemId));
    expect(visible).toHaveLength(1);
    expect(visible[0]!.name).toBe(SPEC_DEFAULT_VISIBLE_NAME);
    expect(visible[0]!.purchaseUnitPrice).toBe(100);

    visible[0]!.purchaseUnitPrice = 999;
    store.upsertSpec(visible[0]!);

    category.usesSpecs = false;
    store.upsertItemCategory(category);

    const basesAfter = store.specs.filter((s) => s.itemId === itemId && s.isBase);
    expect(basesAfter).toHaveLength(1);
    expect(basesAfter[0]!.purchaseUnitPrice).toBe(100);
    expect(basesAfter[0]!.name).toBe(SPEC_BASE_NAME);
    expect(isSelectable(basesAfter[0]!)).toBe(false);
  });
});
