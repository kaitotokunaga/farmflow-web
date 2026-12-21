// 責務: 受注から販売にする保存（saveSales の orderIds）を実 Postgres で確かめる（ロールバックで後片付け）。設計 2026-12-20-sales-orders §4.4・2026-12-22-orders-bundle
import { eq, inArray } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import type { Db } from "@/platform/db/client";
import { salesDocuments, salesLines, salesOrders } from "@/platform/db/schema";
import { NOT_FOUND_MESSAGE } from "@/platform/errors";
import { seedCategory, seedPartner, USER } from "@/testing/purchase-fixtures";
import { salesForm, salesLine } from "@/testing/sales-fixtures";
import { withRollback } from "@/testing/with-rollback";

import { ORDER_CUSTOMER_MISMATCH_MESSAGE, SHORTAGE_CONFIRM_REQUIRED_MESSAGE } from "../rules/sales-input";
import { ORDER_COMPLETED_MESSAGE } from "../rules/sales-order";
import { saveSales } from "./save-sales";

/** 在庫を数える普通の区分（在庫は 0）・得意先・開いている受注 2 件（同じ得意先） */
async function setup(db: Db) {
  const c = await seedCategory(db);
  const customerId = await seedPartner(db, { isSupplier: false, isCustomer: true });
  const addOrder = async (partnerId = customerId) =>
    (
      await db
        .insert(salesOrders)
        .values({ partnerId, categoryId: c.categoryId, specId: c.specId, quantity: "5" })
        .returning({ id: salesOrders.id })
    )[0].id;
  const orderId = await addOrder();
  const otherOrderId = await addOrder();
  const form = (
    o: {
      orderIds?: string[];
      customerId?: string;
      shortageConfirmed?: boolean;
      id?: string;
      version?: number;
      lineCount?: number;
    } = {},
  ) =>
    salesForm({
      customerId,
      orderIds: [orderId],
      lines: Array.from({ length: o.lineCount ?? 1 }, () =>
        salesLine({ categoryId: c.categoryId, specId: c.specId, quantity: "5" }),
      ),
      ...o,
    });
  const orderRow = async (id = orderId) => (await db.select().from(salesOrders).where(eq(salesOrders.id, id)))[0];
  const salesOf = (partnerId = customerId) =>
    db.select({ id: salesDocuments.id }).from(salesDocuments).where(eq(salesDocuments.customerId, partnerId));
  return { ...c, customerId, orderId, otherOrderId, addOrder, form, orderRow, salesOf };
}

describe("受注から販売にする", () => {
  it("orderIds つきの新規の保存は販売を作り、同じトランザクションで受注を済みにする", () =>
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

  it("orderIds つきで既存の販売を保存しようとすると見つからない扱い（受注つきは新規だけ）", () =>
    withRollback(async (db) => {
      const s = await setup(db);
      const { id } = await saveSales(USER, s.form({ orderIds: [] }), db);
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

  it("受注が 1 件なら、販売の得意先が受注と違っても通す（今までどおり）", () =>
    withRollback(async (db) => {
      const s = await setup(db);
      const other = await seedPartner(db, { isSupplier: false, isCustomer: true });
      const { id } = await saveSales(USER, s.form({ customerId: other }), db);
      expect((await s.orderRow()).completedSalesDocumentId).toBe(id);
    }));
});

describe("複数の受注を 1 件の販売にまとめる", () => {
  it("2 件の受注つきの保存は、明細 2 行の販売を 1 件作り、2 件とも済みにする", () =>
    withRollback(async (db) => {
      const s = await setup(db);
      const { id } = await saveSales(USER, s.form({ orderIds: [s.orderId, s.otherOrderId], lineCount: 2 }), db);
      expect(await s.salesOf()).toEqual([{ id }]);
      expect(await db.select().from(salesLines).where(eq(salesLines.documentId, id))).toHaveLength(2);
      const orders = await db
        .select({ completed: salesOrders.completedSalesDocumentId })
        .from(salesOrders)
        .where(inArray(salesOrders.id, [s.orderId, s.otherOrderId]));
      expect(orders).toEqual([{ completed: id }, { completed: id }]);
    }));

  it("大文字の id で渡しても受注が見つかり、まとめて保存できる", () =>
    withRollback(async (db) => {
      const s = await setup(db);
      const { id } = await saveSales(
        USER,
        s.form({ orderIds: [s.orderId.toUpperCase(), s.otherOrderId.toUpperCase()], lineCount: 2 }),
        db,
      );
      expect((await s.orderRow()).completedSalesDocumentId).toBe(id);
      expect((await s.orderRow(s.otherOrderId)).completedSalesDocumentId).toBe(id);
    }));

  it("片方が済みなら ORDER_COMPLETED_MESSAGE で全体を止め、何も書かない", () =>
    withRollback(async (db) => {
      const s = await setup(db);
      await saveSales(USER, s.form({ orderIds: [s.otherOrderId] }), db);
      await expect(
        saveSales(USER, s.form({ orderIds: [s.orderId, s.otherOrderId], lineCount: 2 }), db),
      ).rejects.toThrow(ORDER_COMPLETED_MESSAGE);
      expect(await s.salesOf()).toHaveLength(1);
      expect((await s.orderRow()).completedSalesDocumentId).toBeNull();
    }));

  it("2 件以上で、受注の得意先が販売の得意先と違えば ORDER_CUSTOMER_MISMATCH_MESSAGE で全体を止める", () =>
    withRollback(async (db) => {
      const s = await setup(db);
      const other = await seedPartner(db, { isSupplier: false, isCustomer: true });
      // 販売の画面で得意先を変えた
      await expect(
        saveSales(USER, s.form({ orderIds: [s.orderId, s.otherOrderId], customerId: other, lineCount: 2 }), db),
      ).rejects.toThrow(ORDER_CUSTOMER_MISMATCH_MESSAGE);
      // 別の得意先の受注が混ざった
      const foreign = await s.addOrder(other);
      await expect(saveSales(USER, s.form({ orderIds: [s.orderId, foreign], lineCount: 2 }), db)).rejects.toThrow(
        ORDER_CUSTOMER_MISMATCH_MESSAGE,
      );
      expect(await s.salesOf()).toEqual([]);
      expect(await s.salesOf(other)).toEqual([]);
      expect((await s.orderRow()).completedSalesDocumentId).toBeNull();
      expect((await s.orderRow(foreign)).completedSalesDocumentId).toBeNull();
    }));

  it("既存の販売への orderIds（2 件）は見つからない扱いで拒む", () =>
    withRollback(async (db) => {
      const s = await setup(db);
      const { id } = await saveSales(USER, s.form({ orderIds: [] }), db);
      await expect(
        saveSales(USER, s.form({ id, version: 1, orderIds: [s.orderId, s.otherOrderId] }), db),
      ).rejects.toThrow(NOT_FOUND_MESSAGE);
      expect((await s.orderRow()).completedSalesDocumentId).toBeNull();
      expect((await s.orderRow(s.otherOrderId)).completedSalesDocumentId).toBeNull();
    }));
});
