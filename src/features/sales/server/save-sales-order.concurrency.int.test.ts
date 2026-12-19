// 責務: 同じ受注から 2 つの販売の保存が別の接続で同時に走っても、販売は 1 件だけになり、もう片方は ORDER_COMPLETED_MESSAGE で止まることを実 Postgres で確かめる（設計 2026-12-20-sales-orders §4.4）。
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
import { seedCategory, seedPartner, USER } from "@/testing/purchase-fixtures";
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
let created: { categoryId: string; unitId: string; specId: string; customerId: string } | null = null;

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
    if (!created) return;
    const c = created;
    await seed.transaction(async (tx) => {
      await tx.execute(sql`SET LOCAL session_replication_role = replica`);
      await tx.delete(salesOrders).where(eq(salesOrders.partnerId, c.customerId));
      const salesIds = (
        await tx
          .select({ id: salesDocuments.id })
          .from(salesDocuments)
          .where(eq(salesDocuments.customerId, c.customerId))
      ).map((r) => r.id);
      if (salesIds.length > 0) {
        await tx.delete(salesLines).where(inArray(salesLines.documentId, salesIds));
        await tx.delete(salesDocumentVersions).where(inArray(salesDocumentVersions.documentId, salesIds));
        await tx.delete(salesDocuments).where(inArray(salesDocuments.id, salesIds));
      }
      await tx.delete(specs).where(eq(specs.id, c.specId));
      await tx.delete(items).where(eq(items.categoryId, c.categoryId));
      await tx.delete(units).where(eq(units.id, c.unitId));
      await tx.delete(itemCategories).where(eq(itemCategories.id, c.categoryId));
      await tx.delete(partners).where(eq(partners.id, c.customerId));
      await tx.delete(numberSequences).where(eq(numberSequences.period, "208801"));
    });
  } finally {
    await Promise.all([seed, a, b, holder].map((db) => db.$client.end()));
  }
});

describe("同じ受注から販売にする保存が同時に走る", () => {
  it("販売は 1 件だけでき、もう片方は ORDER_COMPLETED_MESSAGE で止まる", async () => {
    const c = await seedCategory(seed);
    const customerId = await seedPartner(seed, { isSupplier: false, isCustomer: true });
    created = { ...c, customerId };
    const [order] = await seed
      .insert(salesOrders)
      .values({ partnerId: customerId, categoryId: c.categoryId, specId: c.specId, quantity: "5" })
      .returning({ id: salesOrders.id });
    const save = (db: Db) =>
      saveSales(
        USER,
        salesForm({
          customerId,
          salesDate: SALES_DATE,
          orderId: order.id,
          lines: [salesLine({ categoryId: c.categoryId, specId: c.specId, quantity: "5" })],
        }),
        db,
      );

    // 受注の行を別の接続で押さえ、2 つの保存がどちらもそのロックを待ってから離す
    let release!: () => void;
    const released = new Promise<void>((r) => (release = r));
    let locked!: () => void;
    const isLocked = new Promise<void>((r) => (locked = r));
    const hold = holder.transaction(async (tx) => {
      await tx.select({ id: salesOrders.id }).from(salesOrders).where(eq(salesOrders.id, order.id)).for("update");
      locked();
      await released;
    });
    await isLocked;
    const run = (db: Db) => settle(save(db));
    const pending: ReturnType<typeof run>[] = [];
    try {
      pending.push(run(a));
      await waitForWaiters(1);
      pending.push(run(b));
      await waitForWaiters(2);
    } finally {
      // 待ちが崩れても押さえを離す（離さないと後片付けがこの行で止まる）
      release();
      await hold;
    }
    const results = await Promise.all(pending);

    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.flatMap((r) => (r.ok ? [] : [r.error.message]))).toEqual([ORDER_COMPLETED_MESSAGE]);
    const sales = await seed
      .select({ id: salesDocuments.id })
      .from(salesDocuments)
      .where(eq(salesDocuments.customerId, customerId));
    expect(sales).toHaveLength(1);
    const [o] = await seed.select().from(salesOrders).where(eq(salesOrders.id, order.id));
    expect(o.completedSalesDocumentId).toBe(sales[0].id);
  });
});
