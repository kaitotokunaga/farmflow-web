// 責務: 在庫のカードの読み出し（設計 2026-12-12 §5.2）を実 Postgres で確かめる（ロールバックで後片付け）
import { expect, test } from "vitest";

import type { Db } from "@/platform/db/client";
import {
  invAdjust,
  invAuxType,
  invCategory,
  invItem,
  invPurchase,
  invSale,
  invSpec,
  uniq,
} from "@/testing/inventory-fixtures";
import { seedPartner } from "@/testing/purchase-fixtures";
import { withRollback } from "@/testing/with-rollback";

import type { InventoryFilter } from "../rules/inventory-query";
import { getInventoryFilterOptions, listInventoryCards, type InventoryCard } from "./inventory-cards";

const filter = (o: Partial<InventoryFilter> = {}): InventoryFilter => ({
  mode: "item",
  supplierId: null,
  categoryId: null,
  itemId: null,
  specId: null,
  status: null,
  q: "",
  ...o,
});
const T = "2090-01-10T10:00:00+09:00";
const D = "2090-01-10";

const plain = (c: InventoryCard) => ({
  title: c.title,
  quantity: c.quantity.toKey(),
  aux: c.aux.map((a) => `${a.name} ${a.quantity.toKey()}${a.unitName}`),
  status: c.status,
  bar: c.bar,
  breakdown: c.breakdown.map((b) => `${b.label} ${b.quantity.toKey()} ${b.share}`),
});

/** 仕入先で分ける・規格を使う区分。品目（閾値 1500〜2000）と規格 2L（閾値 100〜1000）・L（閾値なし）。仕入先 A が 2L を 800、B が L を 450 */
async function splitSetup(db: Db) {
  const c = await invCategory(db, { splitInventoryBySupplier: true, usesSpecs: true, allowsAuxiliaryQuantity: true });
  const item = await invItem(db, c.id, { stockLow: "1500", stockMax: "2000" });
  const s2l = await invSpec(db, item.id, {
    name: "2L",
    isBase: false,
    sortOrder: 0,
    stockLow: "100",
    stockMax: "1000",
  });
  const sl = await invSpec(db, item.id, { name: "L", isBase: false, sortOrder: 1 });
  await invSpec(db, item.id); // 裏の規格（残なし）
  const pa = await seedPartner(db, { name: uniq("A仕入先") });
  const pb = await seedPartner(db, { name: uniq("B仕入先") });
  const pallet = await invAuxType(db, c.id, "パレット");
  await invPurchase(db, { partnerId: pa, date: D, createdAt: T }, [
    { specId: s2l, quantity: "800", aux: [{ typeId: pallet, name: "パレット", unitName: "枚", quantity: "12" }] },
  ]);
  await invPurchase(db, { partnerId: pb, date: D, createdAt: T }, [{ specId: sl, quantity: "450" }]);
  const names = async (id: string) => (await getInventoryFilterOptions(db)).suppliers.find((s) => s.id === id)!.name;
  return { c, item, s2l, sl, pa, pb, paName: await names(pa), pbName: await names(pb) };
}

test("listInventoryCards: 品目単位は品目ごと、内訳は仕入先：規格。閾値は品目の値で状態と棒", async () => {
  await withRollback(async (db) => {
    const x = await splitSetup(db);
    const cards = await listInventoryCards(filter({ categoryId: x.c.id }), db);
    expect(cards.map(plain)).toEqual([
      {
        title: x.item.name,
        quantity: "1250",
        aux: ["パレット 12枚"],
        status: "low",
        bar: { ratio: 0.625, lowMark: 0.75 },
        breakdown: [`${x.paName}：2L 800 0.64`, `${x.pbName}：L 450 0.36`],
      },
    ]);
    expect(cards[0]).toMatchObject({
      key: x.item.id,
      itemId: x.item.id,
      specId: null,
      categoryId: x.c.id,
      split: true,
    });
    expect(cards[0].breakdown.map((b) => [b.partnerId, b.specId])).toEqual([
      [x.pa, x.s2l],
      [x.pb, x.sl],
    ]);
  });
});

test("listInventoryCards: 品目×規格は規格ごと。閾値は規格の値で、規格が空なら品目に値があっても棒なし・状態は適正か不足", async () => {
  await withRollback(async (db) => {
    const x = await splitSetup(db);
    const cards = await listInventoryCards(filter({ mode: "spec", categoryId: x.c.id }), db);
    expect(cards.map(plain)).toEqual([
      {
        title: `${x.item.name}：2L`,
        quantity: "800",
        aux: ["パレット 12枚"],
        status: "normal",
        bar: { ratio: 0.8, lowMark: 0.1 },
        breakdown: [`${x.paName} 800 1`],
      },
      {
        title: `${x.item.name}：L`,
        quantity: "450",
        aux: [],
        status: "normal",
        bar: null,
        breakdown: [`${x.pbName} 450 1`],
      },
    ]);
    expect(cards.map((c) => [c.key, c.specId])).toEqual([
      [x.s2l, x.s2l],
      [x.sl, x.sl],
    ]);
  });
});

test("listInventoryCards: 残が 0 の品目も出る。付帯だけ残る品目の付帯も出る（Review Focus 4）", async () => {
  await withRollback(async (db) => {
    const c = await invCategory(db, { allowsAuxiliaryQuantity: true });
    const item = await invItem(db, c.id);
    const spec = await invSpec(db, item.id);
    const box = await invAuxType(db, c.id, "箱");
    const p = await seedPartner(db);
    const customer = await seedPartner(db, { isSupplier: false, isCustomer: true });
    await invPurchase(db, { partnerId: p, date: D, createdAt: T }, [
      { specId: spec, quantity: "10", aux: [{ typeId: box, name: "箱", unitName: "個", quantity: "5" }] },
    ]);
    await invSale(db, { customerId: customer, date: D, createdAt: T }, [
      { specId: spec, sourcePartnerId: p, quantity: "10" },
    ]);
    const cards = await listInventoryCards(filter({ categoryId: c.id }), db);
    expect(cards.map(plain)).toEqual([
      { title: item.name, quantity: "0", aux: ["箱 5個"], status: "normal", bar: null, breakdown: [] },
    ]);
    expect(cards[0].split).toBe(false);
  });
});

test("listInventoryCards: 仕入先で絞ると仕入先の無い残は外れ、絞らなければ内訳に 仕入先なし（Review Focus 2）", async () => {
  await withRollback(async (db) => {
    const c = await invCategory(db, { splitInventoryBySupplier: true });
    const item = await invItem(db, c.id);
    const spec = await invSpec(db, item.id);
    const pa = await seedPartner(db);
    const customer = await seedPartner(db, { isSupplier: false, isCustomer: true });
    await invPurchase(db, { partnerId: pa, date: D, createdAt: T }, [{ specId: spec, quantity: "100" }]);
    await invSale(db, { customerId: customer, date: D, createdAt: T }, [{ specId: spec, quantity: "30" }]);

    const all = await listInventoryCards(filter({ categoryId: c.id }), db);
    expect(all.map((x) => x.quantity.toKey())).toEqual(["70"]);
    expect(all[0].breakdown.map((b) => [b.label, b.partnerId, b.quantity.toKey()])).toEqual([
      [expect.stringContaining("仕入先T"), pa, "100"],
      ["仕入先なし", null, "-30"],
    ]);

    const byA = await listInventoryCards(filter({ categoryId: c.id, supplierId: pa }), db);
    expect(byA.map((x) => [x.quantity.toKey(), x.breakdown.length])).toEqual([["100", 1]]);
  });
});

test("listInventoryCards: 在庫 OFF の区分の品目は出ない。キーワードは品目・規格・仕入先・区分のどれかに当たり、カードは丸ごと残る", async () => {
  await withRollback(async (db) => {
    const tok = uniq("ｷｰ");
    // 仕入先名で当たるのはキーに仕入先がある（仕入先で分ける）区分だけ
    const on = await invCategory(db, { usesSpecs: true, splitInventoryBySupplier: true, sortOrder: 0 });
    const onNamed = await invCategory(db, { name: `区分${tok}`, sortOrder: 1 });
    const off = await invCategory(db, { name: `切${tok}`, tracksInventory: false });
    const p = await seedPartner(db);
    const pNamed = await seedPartner(db, { name: `仕入先${tok}` });
    const make = async (
      categoryId: string,
      itemName: string,
      specName: string | null,
      partnerId: string,
      sortOrder: number,
    ) => {
      const item = await invItem(db, categoryId, { name: itemName, sortOrder });
      const spec = await invSpec(db, item.id, specName ? { name: specName, isBase: false } : {});
      await invPurchase(db, { partnerId, date: D, createdAt: T }, [{ specId: spec, quantity: "1" }]);
      specOf.set(item.name, spec);
      return item.name;
    };
    const specOf = new Map<string, string>();
    const byItem = await make(on.id, `品目${tok}`, null, p, 0);
    const bySpec = await make(on.id, uniq("品目"), `規格${tok}`, p, 1);
    const bySupplier = await make(on.id, uniq("品目"), null, pNamed, 2);
    // 当たらない仕入先の残も持つ
    await invPurchase(db, { partnerId: p, date: D, createdAt: T }, [
      { specId: specOf.get(bySupplier)!, quantity: "5" },
    ]);
    await make(on.id, uniq("品目"), null, p, 3);
    const byCategory = await make(onNamed.id, uniq("品目"), null, p, 0);
    await make(off.id, `品目${tok}OFF`, null, p, 0);

    const cards = await listInventoryCards(filter({ q: tok.toUpperCase() }), db);
    expect(cards.map((c) => c.title)).toEqual([byItem, bySpec, bySupplier, byCategory]);
    // キーワードはカード単位: 仕入先名で当たっても数量は全体の合計のまま、内訳も全部
    expect(cards[2].quantity.toKey()).toBe("6");
    expect(cards[2].breakdown).toHaveLength(2);
  });
});

test("listInventoryCards: 状態で絞ると、その状態のカードだけ", async () => {
  await withRollback(async (db) => {
    const c = await invCategory(db);
    const make = async (qty: string, sortOrder: number) => {
      const item = await invItem(db, c.id, { stockLow: "10", stockMax: "100", sortOrder });
      const spec = await invSpec(db, item.id);
      await invAdjust(db, { specId: spec, before: "0", after: qty, occurredAt: T, createdAt: T });
      return item.id;
    };
    await make("-5", 0);
    const low = await make("5", 1);
    await make("50", 2);
    await make("500", 3);
    expect((await listInventoryCards(filter({ categoryId: c.id }), db)).map((x) => x.status)).toEqual([
      "negative",
      "low",
      "normal",
      "over",
    ]);
    const cards = await listInventoryCards(filter({ categoryId: c.id, status: "low" }), db);
    expect(cards.map((x) => x.itemId)).toEqual([low]);
  });
});

test("getInventoryFilterOptions: 区分は在庫 ON だけ、品目・規格は在庫 ON の区分のもの、仕入先は is_supplier", async () => {
  await withRollback(async (db) => {
    const on = await invCategory(db, { usesSpecs: true });
    const off = await invCategory(db, { tracksInventory: false });
    const item = await invItem(db, on.id);
    const spec = await invSpec(db, item.id, { name: "2L", isBase: false });
    const offItem = await invItem(db, off.id);
    const supplier = await seedPartner(db);
    const customer = await seedPartner(db, { isSupplier: false, isCustomer: true });
    const o = await getInventoryFilterOptions(db);
    expect(o.categories.map((x) => x.id)).toContain(on.id);
    expect(o.categories.map((x) => x.id)).not.toContain(off.id);
    expect(o.items).toContainEqual({ id: item.id, name: item.name, categoryId: on.id });
    expect(o.items.map((x) => x.id)).not.toContain(offItem.id);
    expect(o.specs).toContainEqual({ id: spec, name: "2L", itemId: item.id });
    expect(o.suppliers.map((x) => x.id)).toContain(supplier);
    expect(o.suppliers.map((x) => x.id)).not.toContain(customer);
  });
});
