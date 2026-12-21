// 責務: 同じ受注から 2 つの販売の保存が別の接続で同時に走っても、販売は 1 件だけになり、もう片方は ORDER_COMPLETED_MESSAGE で止まることを実 Postgres で確かめる（設計 2026-12-20-sales-orders §4.4）。
// 2 件をまとめる保存が逆の順（[a, b] と [b, a]）で同時に走っても、id の順にロックするので待ちの輪にならない（設計 2026-12-22-orders-bundle）。
// 2 つの接続はコミットしたデータしか見ないので、種はコミットし、最後に消す（版の表は追記だけなので、消すときだけトリガーを止める）
import { eq, inArray, sql } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";

import { createDb, type Db } from "@/platform/db/client";
import {
  itemCategories,
  items,
  numberSequences,
  partners,
  salesDocuments,
  salesDocumentVersions,
  salesLines,
  salesOrders,
  specs,
  units,
} from "@/platform/db/schema";
import { REDUCED, seedPartner, seedSpec, seedUnit, USER } from "@/testing/purchase-fixtures";
import { salesForm, salesLine } from "@/testing/sales-fixtures";
import { testDatabaseUrl } from "@/testing/test-database";

import { ORDER_COMPLETED_MESSAGE } from "../rules/sales-order";
import { saveSales } from "./save-sales";

// 他の結合テストと番号の期間が重ならない日付
const SALES_DATE = "2088-01-20";

const url = testDatabaseUrl();
const seed = createDb(url);
const a = createDb(url);
const b = createDb(url);
const holder = createDb(url);
// 作ったそばから控える（種まきが途中で落ちても、できた分を消す）
const created: { categoryId?: string; unitId?: string; customerId?: string } = {};

const settle = <T>(p: Promise<T>) =>
  p.then(
    (value) => ({ ok: true as const, value }),
    (error: unknown) => ({ ok: false as const, error: error as Error }),
  );

/** ロックを待っている接続が n 個になるまで待つ */
async function waitForWaiters(n: number) {
  for (let i = 0; i < 500; i++) {
    const [{ count }] = await seed.execute<{ count: number }>(
      sql`SELECT count(*)::int AS count FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`,
    );
    if (count >= n) return;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error(`ロックを待つ接続が ${n} 個にならない`);
}

afterAll(async () => {
  try {
    const { categoryId, unitId, customerId } = created;
    // 種が入れる行: 区分・単位・品目・規格（seedSpec）・得意先、テストが入れる受注・販売（明細・版）・番号。税率区分は種まき済みのもの
    await seed.transaction(async (tx) => {
      await tx.execute(sql`SET LOCAL session_replication_role = replica`);
      if (categoryId) await tx.delete(salesOrders).where(eq(salesOrders.categoryId, categoryId));
      if (customerId) {
        const salesIds = (
          await tx
            .select({ id: salesDocuments.id })
            .from(salesDocuments)
            .where(eq(salesDocuments.customerId, customerId))
        ).map((r) => r.id);
        if (salesIds.length > 0) {
          await tx.delete(salesLines).where(inArray(salesLines.documentId, salesIds));
          await tx.delete(salesDocumentVersions).where(inArray(salesDocumentVersions.documentId, salesIds));
          await tx.delete(salesDocuments).where(inArray(salesDocuments.id, salesIds));
        }
        await tx.delete(partners).where(eq(partners.id, customerId));
      }
      if (categoryId) {
        const itemIds = tx.select({ id: items.id }).from(items).where(eq(items.categoryId, categoryId));
        await tx.delete(specs).where(inArray(specs.itemId, itemIds));
        await tx.delete(items).where(eq(items.categoryId, categoryId));
        await tx.delete(itemCategories).where(eq(itemCategories.id, categoryId));
      }
      if (unitId) await tx.delete(units).where(eq(units.id, unitId));
      await tx.delete(numberSequences).where(eq(numberSequences.period, "208801"));
    });
  } finally {
    await Promise.all([seed, a, b, holder].map((db) => db.$client.end()));
  }
});

describe("同じ受注から販売にする保存が同時に走る", () => {
  it("[a, b] と [b, a] の保存が同時に走っても待ちの輪にならず、販売は 1 件だけでき、もう片方は ORDER_COMPLETED_MESSAGE で止まる", async () => {
    // seedCategory と同じ種を、1 行ずつ控えながら入れる
    const [category] = await seed
      .insert(itemCategories)
      .values({
        name: `区分T-${crypto.randomUUID().slice(0, 8)}`,
        defaultTaxCategoryId: REDUCED,
        tracksInventory: true,
      })
      .returning({ id: itemCategories.id });
    created.categoryId = category.id;
    created.unitId = await seedUnit(seed);
    const c = { categoryId: category.id, specId: await seedSpec(seed, category.id, created.unitId) };
    const customerId = (created.customerId = await seedPartner(seed, { isSupplier: false, isCustomer: true }));
    const orders = await seed
      .insert(salesOrders)
      .values([0, 1].map(() => ({ partnerId: customerId, categoryId: c.categoryId, specId: c.specId, quantity: "5" })))
      .returning({ id: salesOrders.id });
    // 保存がロックする順（id の昇順）で先に来る受注を lo
    const [lo, hi] = orders.map((o) => o.id).sort();
    const save = (db: Db, orderIds: string[]) =>
      saveSales(
        USER,
        salesForm({
          customerId,
          salesDate: SALES_DATE,
          orderIds,
          lines: orderIds.map(() => salesLine({ categoryId: c.categoryId, specId: c.specId, quantity: "5" })),
        }),
        db,
      );

    // lo の行を別の接続で押さえ、2 つの保存がどちらもそのロックを待ってから離す。
    // 渡した順にロックすると、[hi, lo] は hi を取ってから lo を待ち、離した後に [lo, hi] と待ちの輪になる
    let release!: () => void;
    const released = new Promise<void>((r) => (release = r));
    let locked!: () => void;
    const isLocked = new Promise<void>((r) => (locked = r));
    const hold = holder.transaction(async (tx) => {
      await tx.select({ id: salesOrders.id }).from(salesOrders).where(eq(salesOrders.id, lo)).for("update");
      locked();
      await released;
    });
    // 押さえる前に落ちたら、待ち続けずにその誤りを出す
    await Promise.race([isLocked, hold]);
    const run = (db: Db, orderIds: string[]) => settle(save(db, orderIds));
    const pending: ReturnType<typeof run>[] = [];
    try {
      pending.push(run(a, [lo, hi]));
      await waitForWaiters(1);
      pending.push(run(b, [hi, lo]));
      await waitForWaiters(2);
    } finally {
      // 待ちが崩れても押さえを離す（離さないと後片付けがこの行で止まる）
      release();
      await hold;
    }
    const results = await Promise.all(pending);

    expect(results.flatMap((r) => (r.ok ? [] : [r.error.message]))).toEqual([ORDER_COMPLETED_MESSAGE]);
    const sales = await seed
      .select({ id: salesDocuments.id })
      .from(salesDocuments)
      .where(eq(salesDocuments.customerId, customerId));
    expect(sales).toHaveLength(1);
    const done = await seed
      .select({ completed: salesOrders.completedSalesDocumentId })
      .from(salesOrders)
      .where(inArray(salesOrders.id, [lo, hi]));
    expect(done).toEqual([{ completed: sales[0].id }, { completed: sales[0].id }]);
  });
});
