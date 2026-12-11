// 責務: 区分と子（加算区分・付帯数量区分）の読み書きを実 Postgres で確かめる（WinUI 版 docker の DB。ロールバックで後片付け）
import { eq, sql } from "drizzle-orm";
import { expect, test } from "vitest";

import type { Db } from "@/platform/db/client";
import { auxiliaryQuantityTypes, itemCategories, surchargeTypes, units } from "@/platform/db/schema";
import { BusinessError } from "@/platform/errors";
import { seedPurchaseLine, setupSales } from "@/testing/sales-fixtures";
import { withRollback } from "@/testing/with-rollback";

import type { UpdateItemCategoryInput } from "../rules/item-category-input";
import {
  createItemCategory,
  getItemCategory,
  listItemCategories,
  PRICING_MODE_LOCKED_MESSAGE,
  reorderItemCategories,
  updateItemCategory,
} from "./item-categories";

// 種まきの行
const SPEC = "77777777-7777-7777-7777-777777777701";
const TAX = "12121212-1212-1212-1212-121212121203";
const REDUCED = "12121212-1212-1212-1212-121212121202";
const USER = "00000000-0000-0000-0000-0000000000a1";

const run = (db: Db, q: string) => db.execute(sql.raw(q));

const flagsOff = {
  pricingMode: "standard",
  tracksInventory: false,
  splitInventoryBySupplier: false,
  allowsSurcharge: false,
  allowsAuxiliaryQuantity: false,
  allowsOwnHarvest: false,
  allowsSettlementAdjustment: false,
  usesSpecs: false,
  printSpecOnDocuments: false,
} as const;

async function make(db: Db, name = "区分T") {
  const { id } = await createItemCategory(USER, { name }, db);
  const [c] = await db.select().from(itemCategories).where(eq(itemCategories.id, id));
  return c;
}

const update = (db: Db, c: { id: string; version: number; name: string }, patch: Partial<UpdateItemCategoryInput>) =>
  updateItemCategory(
    USER,
    {
      id: c.id,
      version: c.version,
      name: c.name,
      defaultTaxCategoryId: REDUCED,
      ...flagsOff,
      surcharges: [],
      auxiliaries: [],
      updatePastNames: false,
      ...patch,
    },
    db,
  );

async function newUnit(db: Db, name: string) {
  const [u] = await db.insert(units).values({ name }).returning({ id: units.id });
  return u.id;
}

test("作成: 在庫・規格 ON、既定は軽減、並び順は最後。一覧に題が出る", async () => {
  await withRollback(async (db) => {
    const before = await listItemCategories(db);
    const c = await make(db);
    expect(c).toMatchObject({
      tracksInventory: true,
      usesSpecs: true,
      defaultTaxCategoryId: REDUCED,
      pricingMode: "standard",
    });
    const [{ max }] = await db.execute<{ max: number }>(sql`select max(sort_order) as max from item_categories`);
    expect(c.sortOrder).toBe(max);
    const list = await listItemCategories(db);
    expect(list).toHaveLength(before.length + 1);
    expect(list.at(-1)).toMatchObject({ name: "区分T", subtitle: "在庫 / 規格 / 標準" });
  });
});

test("調整 ON と在庫・加算 ON を一緒に送ると、調整だけ ON・標準になる", async () => {
  await withRollback(async (db) => {
    const c = await make(db);
    await update(db, c, {
      allowsSettlementAdjustment: true,
      tracksInventory: true,
      allowsSurcharge: true,
      pricingMode: "weight_settlement",
    });
    const d = await getItemCategory(c.id, db);
    expect(d).toMatchObject({ ...flagsOff, allowsSettlementAdjustment: true, version: 2 });
  });
});

test("古い version は競合、別の区分の子の id は NotFound", async () => {
  await withRollback(async (db) => {
    const c = await make(db);
    const other = await make(db, "区分U");
    await expect(update(db, { ...c, version: 99 }, {})).rejects.toMatchObject({ code: "conflict" });
    const [s] = await db
      .insert(surchargeTypes)
      .values({ itemCategoryId: other.id, name: "x", surchargeUnitPrice: 1 })
      .returning({ id: surchargeTypes.id });
    const err = await update(db, c, {
      allowsSurcharge: true,
      surcharges: [{ id: s.id, name: "y", surchargeUnitPrice: 1, isSuspended: false }],
    }).catch((e) => e);
    expect(err).toBeInstanceOf(BusinessError);
  });
});

test("子は配列の順に並び 0 から。入れ替えると入れ替わり、加算 OFF でも子は残る", async () => {
  await withRollback(async (db) => {
    const c = await make(db);
    const row = (name: string) => ({ name, surchargeUnitPrice: 10, isSuspended: false });
    await update(db, c, { allowsSurcharge: true, surcharges: [row("A"), row("B")] });
    let d = (await getItemCategory(c.id, db))!;
    expect(d.surcharges.map((s) => s.name)).toEqual(["A", "B"]);
    const [a, b] = d.surcharges;
    await update(db, { ...c, version: d.version }, { allowsSurcharge: true, surcharges: [{ ...b }, { ...a }] });
    d = (await getItemCategory(c.id, db))!;
    expect(d.surcharges.map((s) => s.name)).toEqual(["B", "A"]);
    await update(db, { ...c, version: d.version }, { allowsSurcharge: false });
    d = (await getItemCategory(c.id, db))!;
    expect(d.allowsSurcharge).toBe(false);
    expect(d.surcharges).toHaveLength(2);
  });
});

test("加算の名前を変える: false なら販売明細は元のまま、true なら名前だけ変わる", async () => {
  await withRollback(async (db) => {
    const c = await make(db);
    await update(db, c, {
      allowsSurcharge: true,
      surcharges: [{ name: "旧", surchargeUnitPrice: 50, isSuspended: false }],
    });
    let d = (await getItemCategory(c.id, db))!;
    const sid = d.surcharges[0].id;
    const P = "00000000-0000-0000-0000-0000000000b1";
    await run(db, `insert into partners (id, name, is_customer) values ('${P}', 'p', true)`);
    await run(
      db,
      `insert into sales_documents (id, document_number, sales_date, customer_id, rounding_method) values ('${P}', 'S-1', '2026-12-01', '${P}', 'floor')`,
    );
    await run(
      db,
      `insert into sales_lines (id, document_id, line_no, spec_id, quantity, unit_price, unit_price_tax_mode, tax_category_id, surcharge_type_id, surcharge_name, surcharge_unit_price, line_amount)
      values ('${P}', '${P}', 1, '${SPEC}', 1, 100, 'exclusive', '${TAX}', '${sid}', '旧', 50, 0)`,
    );
    const name = async () =>
      (await run(db, `select surcharge_name n, surcharge_unit_price p from sales_lines where id='${P}'`))[0];
    await update(
      db,
      { ...c, version: d.version },
      { allowsSurcharge: true, surcharges: [{ id: sid, name: "新", surchargeUnitPrice: 70, isSuspended: false }] },
    );
    expect(await name()).toMatchObject({ n: "旧", p: 50 });
    d = (await getItemCategory(c.id, db))!;
    await update(
      db,
      { ...c, version: d.version },
      {
        allowsSurcharge: true,
        updatePastNames: true,
        surcharges: [{ id: sid, name: "新2", surchargeUnitPrice: 70, isSuspended: false }],
      },
    );
    expect(await name()).toMatchObject({ n: "新2", p: 50 });
  });
});

test("付帯の名前と単位を変えて true: 仕入・販売・在庫調整の name・unit_name が変わり quantity は元のまま", async () => {
  await withRollback(async (db) => {
    const u1 = await newUnit(db, "単位1");
    const u2 = await newUnit(db, "単位2");
    const c = await make(db);
    await update(db, c, {
      allowsAuxiliaryQuantity: true,
      auxiliaries: [{ name: "旧", unitId: u1, isSuspended: false }],
    });
    const d = (await getItemCategory(c.id, db))!;
    const aid = d.auxiliaries[0].id;
    expect(d.auxiliaries[0].unitName).toBe("単位1");
    const P = "00000000-0000-0000-0000-0000000000b1";
    const SU = "00000000-0000-0000-0000-0000000000b2";
    await run(db, `insert into partners (id, name, is_supplier, is_customer) values ('${P}', 'p', true, true)`);
    await run(
      db,
      `insert into sales_documents (id, document_number, sales_date, customer_id, rounding_method) values ('${P}', 'S-1', '2026-12-01', '${P}', 'floor')`,
    );
    await run(
      db,
      `insert into sales_lines (id, document_id, line_no, spec_id, quantity, unit_price, unit_price_tax_mode, tax_category_id, line_amount) values ('${P}', '${P}', 1, '${SPEC}', 1, 100, 'exclusive', '${TAX}', 0)`,
    );
    await run(
      db,
      `insert into purchase_documents (id, kind, document_number, purchase_date, rounding_method) values ('${P}', 'purchase', 'P-1', '2026-12-01', 'floor')`,
    );
    await run(
      db,
      `insert into purchase_lines (id, document_id, line_no, spec_id, partner_id, quantity, unit_price, unit_price_tax_mode, tax_category_id, line_amount) values ('${P}', '${P}', 1, '${SPEC}', '${P}', 1, 100, 'exclusive', '${TAX}', 100)`,
    );
    await run(
      db,
      `insert into inventory_adjustments (id, spec_id, partner_id, reason, quantity_before, quantity_after, quantity_delta, occurred_at) values ('${SU}', '${SPEC}', '${P}', 'stocktake', 0, 1, 1, now())`,
    );
    await run(
      db,
      `insert into purchase_line_auxiliaries (line_id, auxiliary_quantity_type_id, name, unit_name, quantity) values ('${P}', '${aid}', '旧', '単位1', 3)`,
    );
    await run(
      db,
      `insert into sales_line_auxiliaries (line_id, auxiliary_quantity_type_id, name, unit_name, quantity) values ('${P}', '${aid}', '旧', '単位1', 4)`,
    );
    await run(
      db,
      `insert into inventory_adjustment_auxiliaries (adjustment_id, auxiliary_quantity_type_id, name, unit_name, before, after, delta) values ('${SU}', '${aid}', '旧', '単位1', 0, 5, 5)`,
    );
    await update(
      db,
      { ...c, version: d.version },
      {
        allowsAuxiliaryQuantity: true,
        updatePastNames: true,
        auxiliaries: [{ id: aid, name: "新", unitId: u2, isSuspended: false }],
      },
    );
    for (const [t, q] of [
      ["purchase_line_auxiliaries", "quantity"],
      ["sales_line_auxiliaries", "quantity"],
      ["inventory_adjustment_auxiliaries", "after"],
    ])
      expect((await run(db, `select name, unit_name, ${q} q from ${t}`))[0]).toMatchObject({
        name: "新",
        unit_name: "単位2",
      });
    expect((await run(db, `select quantity from purchase_line_auxiliaries`))[0].quantity).toBe("3.0000");
  });
});

test("単位を停止しても、その単位を使う付帯がある区分の unitOptions に残る", async () => {
  await withRollback(async (db) => {
    const u = await newUnit(db, "停止予定");
    const c = await make(db);
    const other = await make(db, "区分U");
    await update(db, c, { allowsAuxiliaryQuantity: true, auxiliaries: [{ name: "a", unitId: u, isSuspended: false }] });
    await db.update(units).set({ isSuspended: true }).where(eq(units.id, u));
    expect((await getItemCategory(c.id, db))!.unitOptions.map((o) => o.id)).toContain(u);
    expect((await getItemCategory(other.id, db))!.unitOptions.map((o) => o.id)).not.toContain(u);
    expect(await db.select().from(auxiliaryQuantityTypes)).toHaveLength(1);
  });
});

test("並べ替え", async () => {
  await withRollback(async (db) => {
    const a = await make(db, "区分A");
    const b = await make(db, "区分B");
    await reorderItemCategories(USER, [b.id, a.id], db);
    const [ra] = await db.select().from(itemCategories).where(eq(itemCategories.id, a.id));
    expect(ra.sortOrder).toBe(1);
  });
});

test("明細のある区分は金額計算方式を変えられない。明細が無ければ変えられる（F-041）", async () => {
  await withRollback(async (db) => {
    const used = await setupSales(db);
    await seedPurchaseLine(db, used, { gross: "10" });
    const [c] = await db.select().from(itemCategories).where(eq(itemCategories.id, used.categoryId));
    const err = await update(db, c, { tracksInventory: true, pricingMode: "standard" }).catch((e) => e);
    expect(err).toMatchObject({ code: "rule_violation", message: PRICING_MODE_LOCKED_MESSAGE });
    // 計算方式を変えなければ他の旗は直せる
    await update(db, c, { tracksInventory: true, pricingMode: "weight_settlement" });

    const fresh = await make(db, "区分V");
    await update(db, fresh, { pricingMode: "weight_settlement" });
    expect(await getItemCategory(fresh.id, db)).toMatchObject({ pricingMode: "weight_settlement" });
  });
});
