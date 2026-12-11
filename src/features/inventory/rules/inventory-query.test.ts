import { describe, expect, it } from "vitest";
import { inventoryHref, parseInventoryQuery, toInventoryQuery } from "./inventory-query";

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const C = "33333333-3333-4333-8333-333333333333";

describe("parseInventoryQuery", () => {
  it("既定値", () => {
    expect(parseInventoryQuery({})).toEqual({
      filter: { mode: "item", supplierId: null, categoryId: null, itemId: null, specId: null, status: null, q: "" },
      log: null,
    });
  });

  it("不正な値は既定に戻す", () => {
    const f = parseInventoryQuery({ mode: "x", status: "bad", item: "not-a-uuid" }).filter;
    expect(f.mode).toBe("item");
    expect(f.status).toBeNull();
    expect(f.itemId).toBeNull();
  });

  it("カードの絞り込み: 親が無い子は捨てる。mode=item では規格を捨てる", () => {
    expect(parseInventoryQuery({ item: B, spec: C }).filter).toMatchObject({ itemId: null, specId: null });
    expect(parseInventoryQuery({ category: A, spec: C, mode: "spec" }).filter.specId).toBeNull();
    expect(parseInventoryQuery({ category: A, item: B, spec: C }).filter.specId).toBeNull();
    expect(parseInventoryQuery({ category: A, item: B, spec: C, mode: "spec" }).filter).toMatchObject({
      categoryId: A,
      itemId: B,
      specId: C,
    });
  });

  it("ログは log=1 と品目があるときだけ。カードの絞り込みとは独立に読む", () => {
    expect(parseInventoryQuery({ log: "1" }).log).toBeNull();
    expect(parseInventoryQuery({ log: "1", logItem: "x" }).log).toBeNull();
    expect(parseInventoryQuery({ logItem: B }).log).toBeNull();
    expect(parseInventoryQuery({ log: "1", logItem: B, logSpec: C, logKind: "sales" }).log).toEqual({
      supplierId: null,
      customerId: null,
      categoryId: null,
      itemId: B,
      specId: C,
      kind: "sales",
      limit: 100,
    });
  });

  it("logLimit は 100〜1000 の 100 刻み、ほかは 100", () => {
    const lim = (logLimit: string) => parseInventoryQuery({ log: "1", logItem: B, logLimit }).log?.limit;
    expect(lim("-5")).toBe(100);
    expect(lim("99999")).toBe(100);
    expect(lim("250")).toBe(100);
    expect(lim("300")).toBe(300);
    expect(lim("1000")).toBe(1000);
  });
});

describe("toInventoryQuery", () => {
  it("既定値は書かない", () => {
    expect(toInventoryQuery(parseInventoryQuery({}).filter, null)).toBe("");
  });

  it("往復しても同じ", () => {
    const q = {
      mode: "spec",
      supplier: A,
      category: A,
      item: B,
      spec: C,
      status: "low",
      q: "紅",
      log: "1",
      logSupplier: A,
      logCustomer: B,
      logCategory: A,
      logItem: B,
      logSpec: C,
      logKind: "stocktake",
      logLimit: "300",
    };
    const parsed = parseInventoryQuery(q);
    expect(parsed.log).not.toBeNull();
    const again = parseInventoryQuery(
      Object.fromEntries(new URLSearchParams(toInventoryQuery(parsed.filter, parsed.log))),
    );
    expect(again).toEqual(parsed);
  });
});

describe("inventoryHref", () => {
  it("条件が無ければ素の /inventory", () => {
    const { filter } = parseInventoryQuery({});
    expect(inventoryHref(filter, null)).toBe("/inventory");
    expect(inventoryHref({ ...filter, mode: "spec" }, null)).toBe("/inventory?mode=spec");
  });
});
