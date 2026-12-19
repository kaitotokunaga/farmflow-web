// 責務: 受注から販売にする保存（saveSales の orderId）を実 Postgres で確かめる（ロールバックで後片付け）。設計 2026-12-20-sales-orders §4.4
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import type { Db } from "@/platform/db/client";
import { salesDocuments, salesOrders } from "@/platform/db/schema";
import { NOT_FOUND_MESSAGE } from "@/platform/errors";
import { seedCategory, seedPartner, USER } from "@/testing/purchase-fixtures";
import { salesForm, salesLine } from "@/testing/sales-fixtures";
import { withRollback } from "@/testing/with-rollback";

import { SHORTAGE_CONFIRM_REQUIRED_MESSAGE } from "../rules/sales-input";
import { ORDER_COMPLETED_MESSAGE } from "../rules/sales-order";
import { saveSales } from "./save-sales";

/** 在庫を数える普通の区分（在庫は 0）・得意先・開いている受注 */
async function setup(db: Db) {
  const c = await seedCategory(db);
  const customerId = await seedPartner(db, { isSupplier: false, isCustomer: true });
  const [order] = await db
    .insert(salesOrders)
    .values({ partnerId: customerId, categoryId: c.categoryId, specId: c.specId, quantity: "5" })
    .returning({ id: salesOrders.id });
  const form = (o: { orderId?: string | null; shortageConfirmed?: boolean; id?: string; version?: number } = {}) =>
    salesForm({
      customerId,
      orderId: order.id,
      lines: [salesLine({ categoryId: c.categoryId, specId: c.specId, quantity: "5" })],
      ...o,
    });
  const orderRow = async () => (await db.select().from(salesOrders).where(eq(salesOrders.id, order.id)))[0];
  const salesOf = () =>
    db.select({ id: salesDocuments.id }).from(salesDocuments).where(eq(salesDocuments.customerId, customerId));
  return { ...c, customerId, orderId: order.id, form, orderRow, salesOf };
}

describe("受注から販売にする", () => {
  it("orderId つきの新規の保存は販売を作り、同じトランザクションで受注を済みにする", () =>
    withRollback(async (db) => {
      const s = await setup(db);
      const { id } = await saveSales(USER, s.form(), db);
      const o = await s.orderRow();
      expect(o.completedSalesDocumentId).toBe(id);
      expect(o.completedAt).not.toBeNull();
    }));

  it("済みの受注で保存すると ORDER_COMPLETED_MESSAGE で拒み、販売は増えない", () =>
    withRollback(async (db) => {
      const s = await setup(db);
      await saveSales(USER, s.form(), db);
      await expect(saveSales(USER, s.form(), db)).rejects.toThrow(ORDER_COMPLETED_MESSAGE);
      expect(await s.salesOf()).toHaveLength(1);
    }));

  it("orderId つきで既存の販売を保存しようとすると見つからない扱い（受注つきは新規だけ）", () =>
    withRollback(async (db) => {
      const s = await setup(db);
      const { id } = await saveSales(USER, s.form({ orderId: null }), db);
      await expect(saveSales(USER, s.form({ id, version: 1 }), db)).rejects.toThrow(NOT_FOUND_MESSAGE);
      expect((await s.orderRow()).completedSalesDocumentId).toBeNull();
    }));

  it("在庫不足の確認で止まった保存は、受注を開いたままにする", () =>
    withRollback(async (db) => {
      const s = await setup(db);
      await expect(saveSales(USER, s.form({ shortageConfirmed: false }), db)).rejects.toThrow(
        SHORTAGE_CONFIRM_REQUIRED_MESSAGE,
      );
      const o = await s.orderRow();
      expect(o.completedSalesDocumentId).toBeNull();
      expect(o.completedAt).toBeNull();
      expect(await s.salesOf()).toEqual([]);
    }));
});
