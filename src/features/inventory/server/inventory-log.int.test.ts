// 責務: 在庫変化ログの読み出し（設計 2026-12-12 §5.3）を実 Postgres で確かめる（ロールバックで後片付け）
import { expect, test } from "vitest";

import {
  invAdjust,
  invAuxType,
  invCategory,
  invItem,
  invPurchase,
  invSale,
  invSpec,
} from "@/testing/inventory-fixtures";
import { seedPartner } from "@/testing/purchase-fixtures";
import { withRollback } from "@/testing/with-rollback";

import type { InventoryLogQuery } from "../rules/inventory-query";
import { documentHref } from "../rules/inventory-text";
import { getInventoryLog, type InventoryLogRow } from "./inventory-log";

const query = (o: Partial<InventoryLogQuery> & { itemId: string }): InventoryLogQuery => ({
  supplierId: null,
  customerId: null,
  categoryId: null,
  specId: null,
  kind: null,
  limit: 100,
  ...o,
});

const plain = (r: InventoryLogRow) => ({
  kind: r.kind,
  quantity: r.quantity.toKey(),
  excluded: r.excluded,
  aux: r.auxDelta.map((a) => `${a.name} ${a.quantity.toKey()}${a.unitName}`),
  summary: r.summary,
  href: documentHref(r),
});

test("getInventoryLog: 日付の新しい順、同じ日は登録の新しい順。種別「仕入」は収穫も含む。得意先で絞っても上の数量は変わらない", async () => {
  await withRollback(async (db) => {
    const c = await invCategory(db, { splitInventoryBySupplier: true });
    const item = await invItem(db, c.id, { stockLow: "10", stockMax: "200" });
    const spec = await invSpec(db, item.id);
    const pa = await seedPartner(db);
    const customer = await seedPartner(db, { isSupplier: false, isCustomer: true, name: "得意先ログ" });
    const p = await invPurchase(db, { partnerId: pa, date: "2090-01-10", createdAt: "2090-01-10T10:00:00+09:00" }, [
      { specId: spec, quantity: "100", memo: "初回" },
    ]);
    const h = await invPurchase(
      db,
      { kind: "harvest", partnerId: pa, date: "2090-01-11", createdAt: "2090-01-11T09:00:00+09:00" },
      [{ specId: spec, quantity: "20" }],
    );
    const s = await invSale(db, { customerId: customer, date: "2090-01-11", createdAt: "2090-01-11T12:00:00+09:00" }, [
      { specId: spec, quantity: "30", allocations: [{ purchaseLineId: p.lineIds[0], quantity: "30" }] },
    ]);
    await invAdjust(db, {
      specId: spec,
      partnerId: pa,
      before: "90",
      after: "80",
      occurredAt: "2090-01-12T08:00:00+09:00",
      createdAt: "2090-01-12T08:00:00+09:00",
    });

    const log = (await getInventoryLog(query({ itemId: item.id }), db))!;
    expect(log.header).toMatchObject({ categoryName: c.name, itemName: item.name, split: true });
    expect(log.header.quantity.toKey()).toBe("80");
    expect(log.header.bar).toEqual({ ratio: 0.4, lowMark: 0.05 });
    expect(log.rows.map(plain)).toEqual([
      { kind: "stocktake", quantity: "-10", excluded: null, aux: [], summary: "棚卸（90.0→80.0）", href: null },
      {
        kind: "sales",
        quantity: "-30",
        excluded: null,
        aux: [],
        summary: s.documentNumber,
        href: `/sales/${s.documentId}`,
      },
      {
        kind: "harvest",
        quantity: "20",
        excluded: null,
        aux: [],
        summary: h.documentNumber,
        href: `/harvests/${h.documentId}`,
      },
      {
        kind: "purchase",
        quantity: "100",
        excluded: null,
        aux: [],
        summary: p.documentNumber,
        href: `/purchases/${c.id}/${p.documentId}`,
      },
    ]);
    expect(log.rows[1]).toMatchObject({ customerName: "得意先ログ", bizDate: "2090-01-11" });
    expect(log.rows[3].supplierName).toEqual(expect.stringContaining("仕入先T"));
    expect(log.rows[3]).toMatchObject({ memo: "初回", customerName: null, specLabel: "" });
    expect(log.rows[0].bizDate).toBe("2090-01-12");
    expect(log.customers).toEqual([{ id: customer, name: "得意先ログ" }]);
    expect(log.hasMore).toBe(false);
    expect(new Set(log.rows.map((r) => r.key)).size).toBe(4);

    const purchases = (await getInventoryLog(query({ itemId: item.id, kind: "purchase" }), db))!;
    expect(purchases.rows.map((r) => r.kind)).toEqual(["harvest", "purchase"]);

    const byCustomer = (await getInventoryLog(query({ itemId: item.id, customerId: customer }), db))!;
    expect(byCustomer.rows.map((r) => r.kind)).toEqual(["sales"]);
    expect(byCustomer.header.quantity.toKey()).toBe("80");

    // 仕入先を選ぶと、上の棒は閾値でなく割合（|絞った数量|÷|品目全体|）
    const other = await seedPartner(db);
    const byA = (await getInventoryLog(query({ itemId: item.id, supplierId: pa }), db))!;
    expect(byA.header.bar).toEqual({ ratio: 1, lowMark: null });
    const byOther = (await getInventoryLog(query({ itemId: item.id, supplierId: other }), db))!;
    expect(byOther.header.bar).toEqual({ ratio: 0, lowMark: null });
  });
});

test("getInventoryLog: 確定済み・紐づけなしの行は増減 0 と excluded。重量未確定の仕入の摘要に（重量未確定）", async () => {
  await withRollback(async (db) => {
    const c = await invCategory(db, { pricingMode: "weight_settlement" });
    const item = await invItem(db, c.id);
    const spec = await invSpec(db, item.id);
    const pa = await seedPartner(db);
    const customer = await seedPartner(db, { isSupplier: false, isCustomer: true });
    const pending = await invPurchase(
      db,
      { partnerId: pa, date: "2090-01-10", createdAt: "2090-01-10T10:00:00+09:00" },
      [{ specId: spec, quantity: null, gross: "100" }],
    );
    await invPurchase(db, { partnerId: pa, date: "2090-01-09", createdAt: "2090-01-09T10:00:00+09:00" }, [
      { specId: spec, quantity: "90", gross: "100", fixed: true },
    ]);
    await invSale(db, { customerId: customer, date: "2090-01-11", createdAt: "2090-01-11T10:00:00+09:00" }, [
      { specId: spec, sourcePartnerId: pa, quantity: "5" },
    ]);
    const log = (await getInventoryLog(query({ itemId: item.id }), db))!;
    expect(log.rows.map((r) => [r.kind, r.quantity.toKey(), r.excluded])).toEqual([
      ["sales", "0", "unallocated"],
      ["purchase", "100", null],
      ["purchase", "0", "fixed"],
    ]);
    expect(log.rows[1].summary).toBe(`${pending.documentNumber}（重量未確定）`);
    expect(log.header.quantity.toKey()).toBe("100");
    // 上限が無ければ空の溝。仕入先で分けない区分は仕入先の列が空（—）
    expect(log.header.bar).toEqual({ ratio: 0, lowMark: null });
    expect(log.rows.map((r) => r.supplierName)).toEqual([null, null, null]);
  });
});

test("getInventoryLog: 紐づけ 2 つの販売明細の付帯は最初の行にだけ付く（Review Focus 1）", async () => {
  await withRollback(async (db) => {
    const c = await invCategory(db, {
      pricingMode: "weight_settlement",
      splitInventoryBySupplier: true,
      allowsAuxiliaryQuantity: true,
    });
    const item = await invItem(db, c.id);
    const spec = await invSpec(db, item.id);
    const pallet = await invAuxType(db, c.id, "パレット");
    const pa = await seedPartner(db);
    const pb = await seedPartner(db);
    const customer = await seedPartner(db, { isSupplier: false, isCustomer: true });
    const a = await invPurchase(db, { partnerId: pa, date: "2090-01-10", createdAt: "2090-01-10T10:00:00+09:00" }, [
      { specId: spec, quantity: null, gross: "100" },
    ]);
    const b = await invPurchase(db, { partnerId: pb, date: "2090-01-09", createdAt: "2090-01-09T10:00:00+09:00" }, [
      { specId: spec, quantity: null, gross: "100" },
    ]);
    // 最初の紐づけは B の仕入
    await invSale(db, { customerId: customer, date: "2090-01-11", createdAt: "2090-01-11T10:00:00+09:00" }, [
      {
        specId: spec,
        quantity: "50",
        allocations: [
          { purchaseLineId: b.lineIds[0], quantity: "20" },
          { purchaseLineId: a.lineIds[0], quantity: "30" },
        ],
        aux: [{ typeId: pallet, name: "パレット", unitName: "枚", quantity: "4" }],
      },
    ]);
    const log = (await getInventoryLog(query({ itemId: item.id, kind: "sales" }), db))!;
    const rows = log.rows.map(plain);
    expect(rows.map((r) => [r.quantity, r.aux])).toEqual(
      expect.arrayContaining([
        ["-20", ["パレット -4枚"]],
        ["-30", []],
      ]),
    );
    expect(rows).toHaveLength(2);
    expect(new Set(log.rows.map((r) => r.key)).size).toBe(2);

    // 最初の紐づけの行を仕入先で外すと、付帯はどこにも出ない
    const onlyA = (await getInventoryLog(query({ itemId: item.id, kind: "sales", supplierId: pa }), db))!;
    expect(onlyA.rows.map(plain).map((r) => [r.quantity, r.aux])).toEqual([["-30", []]]);
    // 割合の棒は品目全体に対する |絞った数量|
    const share = Math.abs(Number(onlyA.header.quantity.toString())) / Math.abs(Number(log.header.quantity.toString()));
    expect(onlyA.header.bar.ratio).toBeCloseTo(Math.min(1, share), 10);
    expect(onlyA.header.bar.lowMark).toBeNull();
  });
});

test("getInventoryLog: 規格・仕入先・数量が同じ紐づけ 2 つでも、付帯はちょうど 1 行に付く（F-042）", async () => {
  await withRollback(async (db) => {
    const c = await invCategory(db, { splitInventoryBySupplier: true, allowsAuxiliaryQuantity: true });
    const item = await invItem(db, c.id);
    const spec = await invSpec(db, item.id);
    const pallet = await invAuxType(db, c.id, "パレット");
    const pa = await seedPartner(db);
    const customer = await seedPartner(db, { isSupplier: false, isCustomer: true });
    const p = await invPurchase(db, { partnerId: pa, date: "2090-01-10", createdAt: "2090-01-10T10:00:00+09:00" }, [
      { specId: spec, quantity: "100" },
      { specId: spec, quantity: "100" },
    ]);
    await invSale(db, { customerId: customer, date: "2090-01-11", createdAt: "2090-01-11T10:00:00+09:00" }, [
      {
        specId: spec,
        quantity: "50",
        allocations: [
          { purchaseLineId: p.lineIds[1], quantity: "25" },
          { purchaseLineId: p.lineIds[0], quantity: "25" },
        ],
        aux: [{ typeId: pallet, name: "パレット", unitName: "枚", quantity: "4" }],
      },
    ]);
    const log = (await getInventoryLog(query({ itemId: item.id, kind: "sales" }), db))!;
    expect(log.rows.map(plain).map((r) => [r.quantity, r.aux])).toEqual([
      ["-25", ["パレット -4枚"]],
      ["-25", []],
    ]);
    expect(new Set(log.rows.map((r) => r.key)).size).toBe(2);
  });
});

test("getInventoryLog: limit を超えると hasMore、棚卸の摘要は 棚卸（前→後）", async () => {
  await withRollback(async (db) => {
    const c = await invCategory(db);
    const item = await invItem(db, c.id);
    const spec = await invSpec(db, item.id);
    for (const [i, reason] of (["stocktake", "discard", "stocktake"] as const).entries()) {
      const t = `2090-01-1${i}T10:00:00+09:00`;
      await invAdjust(db, {
        specId: spec,
        reason,
        before: `${i * 10}`,
        after: `${i * 10 + 5}`,
        occurredAt: t,
        createdAt: t,
      });
    }
    const log = (await getInventoryLog(query({ itemId: item.id, limit: 2 }), db))!;
    expect(log.hasMore).toBe(true);
    expect(log.rows.map((r) => r.summary)).toEqual(["棚卸（20.0→25.0）", "破棄（10.0→15.0）"]);
    expect(log.header.quantity.toKey()).toBe("15");

    const all = (await getInventoryLog(query({ itemId: item.id }), db))!;
    expect(all.hasMore).toBe(false);
    expect(all.rows).toHaveLength(3);
  });
});

test("getInventoryLog: 品目が無い・在庫 OFF の区分の品目は null", async () => {
  await withRollback(async (db) => {
    const off = await invCategory(db, { tracksInventory: false });
    const item = await invItem(db, off.id);
    expect(await getInventoryLog(query({ itemId: item.id }), db)).toBeNull();
    expect(await getInventoryLog(query({ itemId: crypto.randomUUID() }), db)).toBeNull();
  });
});

test("getInventoryLog: adjustmentId は理由が棚卸の調整だけ。破棄・仕入は null", async () => {
  await withRollback(async (db) => {
    const c = await invCategory(db);
    const item = await invItem(db, c.id);
    const spec = await invSpec(db, item.id);
    const p = await seedPartner(db);
    await invPurchase(db, { partnerId: p, date: "2090-01-09", createdAt: "2090-01-09T10:00:00+09:00" }, [
      { specId: spec, quantity: "5" },
    ]);
    const st = await invAdjust(db, {
      specId: spec,
      before: "5",
      after: "6",
      occurredAt: "2090-01-11T10:00:00+09:00",
      createdAt: "2090-01-11T10:00:00+09:00",
    });
    await invAdjust(db, {
      specId: spec,
      reason: "discard",
      before: "6",
      after: "5",
      occurredAt: "2090-01-10T10:00:00+09:00",
      createdAt: "2090-01-10T10:00:00+09:00",
    });
    const log = (await getInventoryLog(query({ itemId: item.id }), db))!;
    expect(log.rows.map((r) => [r.kind, r.adjustmentId])).toEqual([
      ["stocktake", st],
      ["stocktake", null],
      ["purchase", null],
    ]);
  });
});
