// 責務: 棚卸の記録・修正・削除と、棚卸前・まとめて棚卸の行の読み出し（設計 2026-12-12-inventory-stocktake §5.1・§5.2・§5.4）を実 Postgres で確かめる（ロールバックで後片付け）
import { eq, inArray } from "drizzle-orm";
import { expect, test } from "vitest";

import type { Db } from "@/platform/db/client";
import {
  auxiliaryQuantityTypes,
  inventoryAdjustmentAuxiliaries,
  inventoryAdjustments,
  partners,
} from "@/platform/db/schema";
import { BusinessError, CONFLICT_MESSAGE } from "@/platform/errors";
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

import {
  RecordStocktakesInput,
  STOCKTAKE_EDIT_MEMO,
  stocktakeKey,
  UpdateStocktakeInput,
  type StocktakeRowInput,
} from "../rules/stocktake";
import { getInventoryLog } from "./inventory-log";
import {
  deleteStocktake,
  getStocktake,
  getStocktakeBefore,
  listStocktakeRows,
  recordStocktakes,
  updateStocktake,
} from "./stocktake";

const USER = "00000000-0000-0000-0000-0000000000a1";
const T = "2090-01-10T10:00:00+09:00";
const D = "2090-01-10";

const record = (db: Db, rows: StocktakeRowInput[]) => recordStocktakes(USER, RecordStocktakesInput.parse({ rows }), db);
const row = (o: Partial<StocktakeRowInput> & Pick<StocktakeRowInput, "itemId" | "specId">): StocktakeRowInput => ({
  partnerId: null,
  before: "10",
  after: "10",
  memo: "",
  aux: [],
  ...o,
});
const code = (p: Promise<unknown>) =>
  p.then(
    () => "ok",
    (e: unknown) => (e instanceof BusinessError ? e.code : String(e)),
  );

/** 仕入先で分けない・規格なしの区分。残 10。付帯 ON なら 箱（残 5）・袋（残なし）の順 */
async function setup(db: Db, o: { aux?: boolean } = {}) {
  const c = await invCategory(db, { allowsAuxiliaryQuantity: o.aux ?? false });
  const item = await invItem(db, c.id);
  const spec = await invSpec(db, item.id);
  const p = await seedPartner(db);
  const box = o.aux ? await invAuxType(db, c.id, "箱") : null;
  const bag = o.aux ? await invAuxType(db, c.id, "袋") : null;
  if (bag) await db.update(auxiliaryQuantityTypes).set({ sortOrder: 1 }).where(eq(auxiliaryQuantityTypes.id, bag));
  await invPurchase(db, { partnerId: p, date: D, createdAt: T }, [
    { specId: spec, quantity: "10", aux: box ? [{ typeId: box, name: "箱", unitName: "個", quantity: "5" }] : [] },
  ]);
  return { c, item, spec, p, box: box!, bag: bag! };
}

const adjustmentsOf = (db: Db, specIds: string[]) =>
  db.select().from(inventoryAdjustments).where(inArray(inventoryAdjustments.specId, specIds));
const childrenOf = async (db: Db, adjustmentId: string) =>
  (
    await db
      .select()
      .from(inventoryAdjustmentAuxiliaries)
      .where(eq(inventoryAdjustmentAuxiliaries.adjustmentId, adjustmentId))
  )
    .map((a) => `${a.name} ${a.before}→${a.after} ${a.delta}`)
    .sort();

test("recordStocktakes: 残 10 に棚卸後 12.5 → 残 12.5、ログに 棚卸（10.0→12.5）、調整は before 10・after 12.5・delta 2.5", async () => {
  await withRollback(async (db) => {
    const x = await setup(db);
    const key = { itemId: x.item.id, specId: x.spec, partnerId: null };
    expect((await getStocktakeBefore(key, db)).quantity.toKey()).toBe("10");

    expect(await record(db, [row({ ...key, after: "12.5", memo: " 数え直し " })])).toEqual({ recorded: 1, stale: [] });

    expect((await getStocktakeBefore(key, db)).quantity.toKey()).toBe("12.5");
    const [adj] = await adjustmentsOf(db, [x.spec]);
    expect([adj.reason, adj.quantityBefore, adj.quantityAfter, adj.quantityDelta, adj.memo, adj.partnerId]).toEqual([
      "stocktake",
      "10.0000",
      "12.5000",
      "2.5000",
      "数え直し",
      null,
    ]);
    const log = (await getInventoryLog(
      { itemId: x.item.id, supplierId: null, customerId: null, categoryId: null, specId: null, kind: null, limit: 10 },
      db,
    ))!;
    // 仕入は 2090 年の日付なので先に並ぶ
    expect(log.rows.map((r) => [r.kind, r.summary, r.adjustmentId])).toEqual([
      ["purchase", expect.any(String), null],
      ["stocktake", "棚卸（10.0→12.5）", adj.id],
    ]);
  });
});

test("recordStocktakes: 付帯 ON の区分。棚卸前は区分の付帯を全部（残なしは 0）、付帯の after が空なら 0（WinUI の BlankAsZero）", async () => {
  await withRollback(async (db) => {
    const x = await setup(db, { aux: true });
    const key = { itemId: x.item.id, specId: x.spec, partnerId: null };
    const before = await getStocktakeBefore(key, db);
    expect(before.aux.map((a) => [a.typeId, a.name, a.quantity.toKey()])).toEqual([
      [x.box, "箱", "5"],
      [x.bag, "袋", "0"],
    ]);
    // 停止中の種類は出ない
    const stopped = await invAuxType(db, x.c.id, "停止");
    await db.update(auxiliaryQuantityTypes).set({ isSuspended: true }).where(eq(auxiliaryQuantityTypes.id, stopped));
    expect((await getStocktakeBefore(key, db)).aux).toHaveLength(2);

    await record(db, [
      row({
        ...key,
        after: "10",
        aux: [
          { typeId: x.box, before: "5", after: "" },
          { typeId: x.bag, before: "0", after: "2" },
        ],
      }),
    ]);
    const [adj] = await adjustmentsOf(db, [x.spec]);
    expect(await childrenOf(db, adj.id)).toEqual(["箱 5.0000→0.0000 -5.0000", "袋 0.0000→2.0000 2.0000"]);
    expect((await getStocktakeBefore(key, db)).aux.map((a) => a.quantity.toKey())).toEqual(["0", "2"]);
  });
});

test("recordStocktakes: 2 行のうち 1 行の棚卸前が今の残と違えば、何も記録せず stale にそのキー", async () => {
  await withRollback(async (db) => {
    const c = await invCategory(db, { usesSpecs: true });
    const item = await invItem(db, c.id);
    const a = await invSpec(db, item.id, { name: "A", isBase: false });
    const b = await invSpec(db, item.id, { name: "B", isBase: false });
    const p = await seedPartner(db);
    await invPurchase(db, { partnerId: p, date: D, createdAt: T }, [
      { specId: a, quantity: "10" },
      { specId: b, quantity: "10" },
    ]);
    const result = await record(db, [
      row({ itemId: item.id, specId: a, after: "11" }),
      row({ itemId: item.id, specId: b, before: "9", after: "11" }),
    ]);
    expect(result).toEqual({ recorded: 0, stale: [stocktakeKey({ specId: b, partnerId: null })] });
    expect(await adjustmentsOf(db, [a, b])).toEqual([]);
  });
});

test("recordStocktakes: 付帯の棚卸前が違っても stale（記録に無い残は 0 と見る）", async () => {
  await withRollback(async (db) => {
    const x = await setup(db, { aux: true });
    const key = { itemId: x.item.id, specId: x.spec, partnerId: null };
    const r = await record(db, [row({ ...key, aux: [{ typeId: x.bag, before: "1", after: "2" }] })]);
    expect(r).toEqual({ recorded: 0, stale: [stocktakeKey(key)] });
  });
});

test("recordStocktakes: 分けない区分に partnerId・区分の外の付帯・在庫 OFF・同じキー 2 行は rule_violation", async () => {
  await withRollback(async (db) => {
    const x = await setup(db, { aux: true });
    const key = { itemId: x.item.id, specId: x.spec };
    expect(await code(record(db, [row({ ...key, partnerId: x.p })]))).toBe("rule_violation");

    const other = await invCategory(db);
    const foreign = await invAuxType(db, other.id, "他");
    expect(await code(record(db, [row({ ...key, aux: [{ typeId: foreign, before: "0", after: "1" }] })]))).toBe(
      "rule_violation",
    );
    expect(await code(record(db, [row(key), row(key)]))).toBe("rule_violation");
    // 規格が品目のものでない
    expect(await code(record(db, [row({ itemId: crypto.randomUUID(), specId: x.spec })]))).toBe("rule_violation");

    const off = await invCategory(db, { tracksInventory: false });
    const offItem = await invItem(db, off.id);
    const offSpec = await invSpec(db, offItem.id);
    expect(await code(record(db, [row({ itemId: offItem.id, specId: offSpec, before: "0" })]))).toBe("rule_violation");
    expect(await adjustmentsOf(db, [x.spec, offSpec])).toEqual([]);
  });
});

test("recordStocktakes: 分ける区分は仕入先ごと。仕入先なしの残の行も数えられる", async () => {
  await withRollback(async (db) => {
    const c = await invCategory(db, { splitInventoryBySupplier: true });
    const item = await invItem(db, c.id);
    const spec = await invSpec(db, item.id);
    const p = await seedPartner(db);
    const customer = await seedPartner(db, { isSupplier: false, isCustomer: true });
    await invPurchase(db, { partnerId: p, date: D, createdAt: T }, [{ specId: spec, quantity: "100" }]);
    await invSale(db, { customerId: customer, date: D, createdAt: T }, [{ specId: spec, quantity: "30" }]);
    const r = await record(db, [
      row({ itemId: item.id, specId: spec, partnerId: p, before: "100", after: "90" }),
      row({ itemId: item.id, specId: spec, partnerId: null, before: "-30", after: "0" }),
    ]);
    expect(r).toEqual({ recorded: 2, stale: [] });
    expect((await getStocktakeBefore({ itemId: item.id, specId: spec, partnerId: p }, db)).quantity.toKey()).toBe("90");
    expect((await getStocktakeBefore({ itemId: item.id, specId: spec, partnerId: null }, db)).quantity.toKey()).toBe(
      "0",
    );
  });
});

test("recordStocktakes: 分ける区分の partnerId は仕入先か自社だけ。得意先だけの取引先・無い取引先は rule_violation", async () => {
  await withRollback(async (db) => {
    const c = await invCategory(db, { splitInventoryBySupplier: true });
    const item = await invItem(db, c.id);
    const spec = await invSpec(db, item.id);
    const customer = await seedPartner(db, { isSupplier: false, isCustomer: true });
    const [self] = await db.select({ id: partners.id }).from(partners).where(eq(partners.isSystemCompany, true));
    const at = (partnerId: string) => row({ itemId: item.id, specId: spec, partnerId, before: "0", after: "1" });
    expect(await code(record(db, [at(customer)]))).toBe("rule_violation");
    expect(await code(record(db, [at(crypto.randomUUID())]))).toBe("rule_violation");
    expect(await adjustmentsOf(db, [spec])).toEqual([]);
    expect(await record(db, [at(self.id)])).toEqual({ recorded: 1, stale: [] });
  });
});

test("recordStocktakes: 複数の規格・付帯をまとめて書き、子行はそれぞれの調整に付く", async () => {
  await withRollback(async (db) => {
    const x = await setup(db, { aux: true });
    const spec2 = await invSpec(db, x.item.id, { name: "B", isBase: false });
    await invPurchase(db, { partnerId: x.p, date: D, createdAt: T }, [{ specId: spec2, quantity: "3" }]);
    const r = await record(db, [
      row({
        itemId: x.item.id,
        specId: spec2,
        before: "3",
        after: "4",
        aux: [{ typeId: x.box, before: "0", after: "1" }],
      }),
      row({ itemId: x.item.id, specId: x.spec, after: "9", aux: [{ typeId: x.box, before: "5", after: "6" }] }),
    ]);
    expect(r).toEqual({ recorded: 2, stale: [] });
    const adjs = new Map((await adjustmentsOf(db, [x.spec, spec2])).map((a) => [a.specId, a]));
    expect(adjs.get(spec2)!.quantityAfter).toBe("4.0000");
    expect(await childrenOf(db, adjs.get(spec2)!.id)).toEqual(["箱 0.0000→1.0000 1.0000"]);
    expect(await childrenOf(db, adjs.get(x.spec)!.id)).toEqual(["箱 5.0000→6.0000 1.0000"]);
  });
});

test("updateStocktake: 付帯の名前・単位は今の種類の値で書き直す（WinUI と同じ）。停止中の種類の子行は記録のまま", async () => {
  await withRollback(async (db) => {
    const x = await setup(db, { aux: true });
    const key = { itemId: x.item.id, specId: x.spec, partnerId: null };
    await record(db, [
      row({
        ...key,
        aux: [
          { typeId: x.box, before: "5", after: "6" },
          { typeId: x.bag, before: "0", after: "1" },
        ],
      }),
    ]);
    const [adj] = await adjustmentsOf(db, [x.spec]);
    await db.update(auxiliaryQuantityTypes).set({ name: "大箱" }).where(eq(auxiliaryQuantityTypes.id, x.box));
    await db
      .update(auxiliaryQuantityTypes)
      .set({ name: "停袋", isSuspended: true })
      .where(eq(auxiliaryQuantityTypes.id, x.bag));
    // 修正のダイアログの見出しも今の名前（停止中は記録の名前）
    expect((await getStocktake(adj.id, db))!.aux.map((a) => a.name)).toEqual(["大箱", "袋"]);

    await updateStocktake(
      USER,
      UpdateStocktakeInput.parse({
        id: adj.id,
        version: 1,
        after: "10",
        aux: [{ typeId: x.box, before: "5", after: "7" }],
      }),
      db,
    );
    expect(await childrenOf(db, adj.id)).toEqual(["大箱 5.0000→7.0000 2.0000", "袋 0.0000→1.0000 1.0000"]);
  });
});

test("updateStocktake: 後を 8 に → delta = 8 − 記録した前、前は変わらず版が上がる。古い版は conflict", async () => {
  await withRollback(async (db) => {
    const x = await setup(db, { aux: true });
    const key = { itemId: x.item.id, specId: x.spec, partnerId: null };
    await record(db, [row({ ...key, after: "12", aux: [{ typeId: x.box, before: "5", after: "6" }] })]);
    const [adj] = await adjustmentsOf(db, [x.spec]);
    const d = (await getStocktake(adj.id, db))!;
    expect(d.version).toBe(1);

    const update = (version: number, after: string) =>
      updateStocktake(
        USER,
        UpdateStocktakeInput.parse({
          id: adj.id,
          version,
          after,
          // 記録した種類の before は入力を使わない
          aux: [{ typeId: x.box, before: "999", after: "4" }],
        }),
        db,
      );
    await update(1, "8");
    const [after] = await adjustmentsOf(db, [x.spec]);
    expect([after.quantityBefore, after.quantityAfter, after.quantityDelta, after.memo, after.version]).toEqual([
      "10.0000",
      "8.0000",
      "-2.0000",
      STOCKTAKE_EDIT_MEMO,
      2,
    ]);
    expect(await childrenOf(db, adj.id)).toEqual(["箱 5.0000→4.0000 -1.0000"]);
    await expect(update(1, "7")).rejects.toThrow(CONFLICT_MESSAGE);
  });
});

test("updateStocktake: 記録に無い付帯の種類を足すと子行が増え、delta = after − 送った before。記録した種類で入力に無いものは残る", async () => {
  await withRollback(async (db) => {
    const x = await setup(db, { aux: true });
    const key = { itemId: x.item.id, specId: x.spec, partnerId: null };
    await record(db, [row({ ...key, aux: [{ typeId: x.box, before: "5", after: "6" }] })]);
    const [adj] = await adjustmentsOf(db, [x.spec]);
    const d = (await getStocktake(adj.id, db))!;
    expect(d.aux.map((a) => [a.name, a.before.toKey(), a.after.toKey(), a.recorded])).toEqual([
      ["箱", "5", "6", true],
      ["袋", "0", "0", false],
    ]);
    await updateStocktake(
      USER,
      UpdateStocktakeInput.parse({
        id: adj.id,
        version: 1,
        after: "10",
        aux: [{ typeId: x.bag, before: "1", after: "3" }],
      }),
      db,
    );
    expect(await childrenOf(db, adj.id)).toEqual(["箱 5.0000→6.0000 1.0000", "袋 1.0000→3.0000 2.0000"]);
  });
});

test("getStocktake: 付帯の種類を停止しても記録した子行が返る。理由が棚卸でなければ null", async () => {
  await withRollback(async (db) => {
    const x = await setup(db, { aux: true });
    const key = { itemId: x.item.id, specId: x.spec, partnerId: null };
    await record(db, [row({ ...key, after: "12.5", memo: "m", aux: [{ typeId: x.box, before: "5", after: "6" }] })]);
    await db.update(auxiliaryQuantityTypes).set({ isSuspended: true }).where(eq(auxiliaryQuantityTypes.id, x.box));
    const [adj] = await adjustmentsOf(db, [x.spec]);
    const d = (await getStocktake(adj.id, db))!;
    expect({
      ...d,
      before: d.before.toKey(),
      after: d.after.toKey(),
      aux: d.aux.map((a) => [a.name, a.recorded]),
    }).toEqual({
      id: adj.id,
      version: 1,
      itemId: x.item.id,
      itemName: x.item.name,
      unitName: expect.any(String),
      specId: x.spec,
      partnerId: null,
      partnerName: null,
      specName: null, // 裏の規格は出さない
      before: "10",
      after: "12.5",
      memo: "m",
      aux: [
        ["箱", true],
        ["袋", false],
      ],
    });

    const discard = await invAdjust(db, {
      specId: x.spec,
      reason: "discard",
      before: "1",
      after: "0",
      occurredAt: T,
      createdAt: T,
    });
    expect(await getStocktake(discard, db)).toBeNull();
    expect(await getStocktake(crypto.randomUUID(), db)).toBeNull();
  });
});

test("getStocktake: 仕入先で分ける区分は仕入先名、見える規格は規格名（修正のダイアログの「仕入先: …　規格: …」）", async () => {
  await withRollback(async (db) => {
    const c = await invCategory(db, { splitInventoryBySupplier: true, usesSpecs: true });
    const item = await invItem(db, c.id);
    const spec = await invSpec(db, item.id, { name: "2L", isBase: false });
    const p = await seedPartner(db);
    await invPurchase(db, { partnerId: p, date: D, createdAt: T }, [{ specId: spec, quantity: "10" }]);
    await record(db, [row({ itemId: item.id, specId: spec, partnerId: p, after: "9" })]);
    const [adj] = await adjustmentsOf(db, [spec]);
    const d = (await getStocktake(adj.id, db))!;
    const [partner] = await db.select({ name: partners.name }).from(partners).where(eq(partners.id, p));
    expect([d.partnerName, d.specName]).toEqual([partner.name, "2L"]);
  });
});

test("deleteStocktake: 残が棚卸前に戻る。古い版は conflict", async () => {
  await withRollback(async (db) => {
    const x = await setup(db, { aux: true });
    const key = { itemId: x.item.id, specId: x.spec, partnerId: null };
    await record(db, [row({ ...key, after: "3", aux: [{ typeId: x.box, before: "5", after: "1" }] })]);
    const [adj] = await adjustmentsOf(db, [x.spec]);
    await expect(deleteStocktake(USER, { id: adj.id, version: 2 }, db)).rejects.toThrow(CONFLICT_MESSAGE);
    await deleteStocktake(USER, { id: adj.id, version: 1 }, db);
    const before = await getStocktakeBefore(key, db);
    expect([before.quantity.toKey(), before.aux[0].quantity.toKey()]).toEqual(["10", "5"]);
    expect(await adjustmentsOf(db, [x.spec])).toEqual([]);
    await expect(deleteStocktake(USER, { id: adj.id, version: 1 }, db)).rejects.toThrow(CONFLICT_MESSAGE);
  });
});

test("listStocktakeRows: 在庫 ON の残の行（残 0 も）。品目名 → （仕入先なし）先頭・仕入先名 → 規格名。キーワードは品目名・ラベル。最終棚卸日", async () => {
  await withRollback(async (db) => {
    const c = await invCategory(db, { splitInventoryBySupplier: true, usesSpecs: true, allowsAuxiliaryQuantity: true });
    const prefix = uniq("棚");
    const item = await invItem(db, c.id, { name: `${prefix}-い` });
    const item2 = await invItem(db, c.id, { name: `${prefix}-あ` });
    const s2l = await invSpec(db, item.id, { name: "2L", isBase: false, sortOrder: 0 });
    const sl = await invSpec(db, item.id, { name: "L", isBase: false, sortOrder: 1 });
    const other = await invSpec(db, item2.id);
    const box = await invAuxType(db, c.id, "箱");
    const pa = await seedPartner(db, { name: `${prefix}A` });
    const pb = await seedPartner(db, { name: `${prefix}B` });
    const customer = await seedPartner(db, { isSupplier: false, isCustomer: true });
    await invPurchase(db, { partnerId: pb, date: D, createdAt: T }, [{ specId: s2l, quantity: "5" }]);
    await invPurchase(db, { partnerId: pa, date: D, createdAt: T }, [
      { specId: sl, quantity: "3", aux: [{ typeId: box, name: "箱", unitName: "個", quantity: "2" }] },
      { specId: s2l, quantity: "4" },
      { specId: other, quantity: "1" },
    ]);
    await invSale(db, { customerId: customer, date: D, createdAt: T }, [{ specId: s2l, quantity: "4" }]);
    // 仕入先 A の 2L を売り切って残 0
    await invSale(db, { customerId: customer, date: D, createdAt: T }, [
      { specId: s2l, quantity: "4", sourcePartnerId: pa, allocations: [] },
    ]);
    await invAdjust(db, {
      specId: s2l,
      partnerId: pb,
      before: "5",
      after: "5",
      occurredAt: "2090-02-01T16:00:00Z",
      createdAt: T,
    });
    await invAdjust(db, {
      specId: s2l,
      partnerId: pb,
      reason: "discard",
      before: "5",
      after: "5",
      occurredAt: "2090-03-01T00:00:00Z",
      createdAt: T,
    });

    const rows = await listStocktakeRows({ categoryId: c.id, itemId: null, keyword: "" }, db);
    expect(
      rows.map((r) => [
        r.itemName,
        r.label,
        r.quantity.toKey(),
        r.aux.map((a) => `${a.name}${a.quantity.toKey()}`).join(),
        r.lastStocktakeDate,
      ]),
    ).toEqual([
      [item2.name, `${prefix}A`, "1", "箱0", null],
      [item.name, "（仕入先なし）：2L", "-4", "箱0", null],
      [item.name, `${prefix}A：2L`, "0", "箱0", null],
      [item.name, `${prefix}A：L`, "3", "箱2", null],
      [item.name, `${prefix}B：2L`, "5", "箱0", "2090-02-02"],
    ]);
    expect(rows[4].key).toBe(stocktakeKey({ specId: s2l, partnerId: pb }));
    expect(rows[4]).toMatchObject({ itemId: item.id, specId: s2l, partnerId: pb, unitName: expect.any(String) });

    const byLabel = await listStocktakeRows({ categoryId: c.id, itemId: null, keyword: `${prefix}b` }, db);
    expect(byLabel.map((r) => r.label)).toEqual([`${prefix}B：2L`]);
    const byItem = await listStocktakeRows({ categoryId: null, itemId: null, keyword: `${prefix}-あ` }, db);
    expect(byItem.map((r) => r.itemName)).toEqual([item2.name]);
    expect(await listStocktakeRows({ categoryId: null, itemId: item2.id, keyword: "" }, db)).toHaveLength(1);
    // キーで読む（絞り込みの条件と関係なく、そのキーの行だけ）
    const byKeys = await listStocktakeRows(
      {
        categoryId: null,
        itemId: null,
        keyword: "",
        keys: [
          { specId: s2l, partnerId: pb },
          { specId: other, partnerId: pa },
        ],
      },
      db,
    );
    expect(byKeys.map((r) => [r.itemName, r.label])).toEqual([
      [item2.name, `${prefix}A`],
      [item.name, `${prefix}B：2L`],
    ]);
    expect(await listStocktakeRows({ categoryId: null, itemId: null, keyword: "", keys: [] }, db)).toEqual([]);
  });
});

test("listStocktakeRows: 在庫 OFF の区分は出ない", async () => {
  await withRollback(async (db) => {
    const off = await invCategory(db, { tracksInventory: false });
    const item = await invItem(db, off.id);
    const spec = await invSpec(db, item.id);
    const p = await seedPartner(db);
    await invPurchase(db, { partnerId: p, date: D, createdAt: T }, [{ specId: spec, quantity: "1" }]);
    expect(await listStocktakeRows({ categoryId: off.id, itemId: null, keyword: "" }, db)).toEqual([]);
  });
});

test("updateStocktake: メモは WinUI と同じく、記録のメモが空なら「棚卸を修正」、あればそのまま", async () => {
  await withRollback(async (db) => {
    const c = await invCategory(db, { usesSpecs: true });
    const item = await invItem(db, c.id);
    const a = await invSpec(db, item.id, { name: "A", isBase: false });
    const b = await invSpec(db, item.id, { name: "B", isBase: false });
    const p = await seedPartner(db);
    await invPurchase(db, { partnerId: p, date: D, createdAt: T }, [
      { specId: a, quantity: "10" },
      { specId: b, quantity: "10" },
    ]);
    await record(db, [row({ itemId: item.id, specId: a }), row({ itemId: item.id, specId: b, memo: "傷み" })]);
    for (const adj of await adjustmentsOf(db, [a, b])) {
      await updateStocktake(USER, UpdateStocktakeInput.parse({ id: adj.id, version: 1, after: "9", aux: [] }), db);
    }
    const memos = new Map((await adjustmentsOf(db, [a, b])).map((x) => [x.specId, x.memo]));
    expect([memos.get(a), memos.get(b)]).toEqual(["棚卸を修正", "傷み"]);
  });
});
