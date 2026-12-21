// 責務: 受注（保存・削除・読み出し・一覧・件数・不足の表）を実 Postgres で確かめる（ロールバックで後片付け）
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import type { Db } from "@/platform/db/client";
import { items, partners, salesOrders, specs } from "@/platform/db/schema";
import { NOT_FOUND_MESSAGE } from "@/platform/errors";
import { invPurchase, invSale } from "@/testing/inventory-fixtures";
import { seedCategory, seedPartner, seedSpecCategory, USER } from "@/testing/purchase-fixtures";
import { withRollback } from "@/testing/with-rollback";

import { boardRowText } from "../rules/order-board";
import { ORDER_COMPLETED_MESSAGE, SaveSalesOrderInput } from "../rules/sales-order";
import {
  countOpenOrders,
  deleteSalesOrder,
  getOrderBoard,
  getOrderFormOptions,
  getSalesOrder,
  getSalesOrders,
  listOpenOrders,
  saveSalesOrder,
} from "./sales-orders";
import { getSalesForm } from "./sales-forms";

const orderForm = (o: Record<string, unknown> & { partnerId: string; categoryId: string; specId: string }) =>
  SaveSalesOrderInput.parse({ id: null, quantity: "", dueDate: "", memo: "", ...o });
const customer = (db: Db) => seedPartner(db, { isSupplier: false, isCustomer: true });
const itemName = async (db: Db, specId: string) => {
  const [r] = await db
    .select({ name: items.name })
    .from(specs)
    .innerJoin(items, eq(items.id, specs.itemId))
    .where(eq(specs.id, specId));
  return r.name;
};
/** 受注を済みにする（販売にする処理は次のタスク。列だけ入れる） */
const complete = async (db: Db, id: string, customerId: string, specId: string) => {
  const sale = await invSale(db, { customerId, date: "2090-01-20", createdAt: "2090-01-20T00:00:00Z" }, [
    { specId, quantity: "1" },
  ]);
  await db
    .update(salesOrders)
    .set({ completedSalesDocumentId: sale.documentId, completedAt: new Date() })
    .where(eq(salesOrders.id, id));
};

describe("sales orders", () => {
  it("保存すると一覧と件数に出て、直すと値が替わり、削除すると消える。created_by が入る", () =>
    withRollback(async (db) => {
      const c = await seedCategory(db);
      const partnerId = await customer(db);
      const before = await countOpenOrders(db);

      const { id } = await saveSalesOrder(
        USER,
        orderForm({ partnerId, categoryId: c.categoryId, specId: c.specId, quantity: "12.50", dueDate: "2090-01-20" }),
        db,
      );
      expect(await countOpenOrders(db)).toBe(before + 1);
      const [partner] = await db.select({ name: partners.name }).from(partners).where(eq(partners.id, partnerId));
      const row = (await listOpenOrders(db)).find((r) => r.id === id);
      expect(row).toMatchObject({
        dueDate: "2090-01-20",
        partnerId,
        partnerName: partner.name,
        label: await itemName(db, c.specId),
        createdBy: USER,
        memo: null,
      });
      expect(row?.quantityText).toMatch(/^12\.5単位T-/);

      await saveSalesOrder(
        USER,
        orderForm({ id, partnerId, categoryId: c.categoryId, specId: c.specId, quantity: "", memo: "朝いち" }),
        db,
      );
      expect(await getSalesOrder(id, db)).toEqual({
        id,
        partnerId,
        categoryId: c.categoryId,
        specId: c.specId,
        quantity: "",
        dueDate: null,
        memo: "朝いち",
        completedSalesDocumentId: null,
      });
      expect((await listOpenOrders(db)).find((r) => r.id === id)?.quantityText).toBe("数量未定");

      await deleteSalesOrder(USER, id, db);
      expect(await getSalesOrder(id, db)).toBeNull();
      expect(await countOpenOrders(db)).toBe(before);
      await expect(deleteSalesOrder(USER, id, db)).rejects.toThrow(NOT_FOUND_MESSAGE);
      await expect(
        saveSalesOrder(USER, orderForm({ id, partnerId, categoryId: c.categoryId, specId: c.specId }), db),
      ).rejects.toThrow(ORDER_COMPLETED_MESSAGE);
    }));

  it("getSalesOrders は渡した id の順に返し、無い id は null", () =>
    withRollback(async (db) => {
      const c = await seedCategory(db);
      const partnerId = await customer(db);
      const add = async () =>
        (await saveSalesOrder(USER, orderForm({ partnerId, categoryId: c.categoryId, specId: c.specId }), db)).id;
      const [first, second] = [await add(), await add()];
      const r = await getSalesOrders([second, crypto.randomUUID(), first], db);
      expect(r.map((o) => o?.id ?? null)).toEqual([second, null, first]);
      expect(await getSalesOrders([], db)).toEqual([]);
    }));

  it("規格を使う区分は「品目：規格」。選べる値は販売の新規と同じ", () =>
    withRollback(async (db) => {
      const s = await seedSpecCategory(db);
      const partnerId = await customer(db);
      const { id } = await saveSalesOrder(
        USER,
        orderForm({ partnerId, categoryId: s.categoryId, specId: s.specL, quantity: "1" }),
        db,
      );
      expect((await listOpenOrders(db)).find((r) => r.id === id)?.label).toBe(`${s.itemName}：L`);

      const opts = await getOrderFormOptions(db);
      expect(opts.customers.map((x) => x.id)).toContain(partnerId);
      expect(opts.categories.map((x) => x.id)).toContain(s.categoryId);
      expect(opts.specs.find((x) => x.id === s.specL)).toMatchObject({
        categoryId: s.categoryId,
        label: `${s.itemName}：L`,
      });
      // 規格を使う区分の裏の規格は出さない
      expect(opts.specs.map((x) => x.id)).not.toContain(s.baseSpecId);
      // 販売の新規で選べる集合と同じ
      const form = (await getSalesForm(null, db))!;
      const ids = (xs: { id: string }[]) => xs.map((x) => x.id);
      expect(ids(opts.customers)).toEqual(ids(form.customers));
      expect(ids(opts.categories)).toEqual(ids(form.categories));
      expect(ids(opts.specs)).toEqual(ids(form.specs));
      expect(opts.specs.map((x) => x.unitName)).toEqual(form.specs.map((x) => x.unitName));
    }));

  it("別の区分の規格・得意先でない取引先・停止した値の新規は拒む。停止した値でも今の受注の値なら直せる", () =>
    withRollback(async (db) => {
      const c = await seedCategory(db);
      const other = await seedCategory(db);
      const partnerId = await customer(db);
      const reject = (o: Partial<Parameters<typeof orderForm>[0]>) =>
        expect(
          saveSalesOrder(USER, orderForm({ partnerId, categoryId: c.categoryId, specId: c.specId, ...o }), db),
        ).rejects.toThrow(NOT_FOUND_MESSAGE);
      await reject({ specId: other.specId });
      await reject({ partnerId: await seedPartner(db) });
      await reject({ specId: crypto.randomUUID() });

      const { id } = await saveSalesOrder(
        USER,
        orderForm({ partnerId, categoryId: c.categoryId, specId: c.specId }),
        db,
      );
      await db.update(specs).set({ isSuspended: true }).where(eq(specs.id, c.specId));
      await db.update(partners).set({ isSuspended: true }).where(eq(partners.id, partnerId));
      await reject({});
      await saveSalesOrder(
        USER,
        orderForm({ id, partnerId, categoryId: c.categoryId, specId: c.specId, quantity: "3" }),
        db,
      );
      expect((await getSalesOrder(id, db))?.quantity).toBe("3");
      // 停止したものは選べる値に出ない
      const opts = await getOrderFormOptions(db);
      expect(opts.specs.map((x) => x.id)).not.toContain(c.specId);
      expect(opts.customers.map((x) => x.id)).not.toContain(partnerId);
    }));

  it("済みの受注は一覧・件数・ボードに出ず、直し・削除は拒む。読み出しは済みも返す", () =>
    withRollback(async (db) => {
      const c = await seedCategory(db);
      const partnerId = await customer(db);
      const before = await countOpenOrders(db);
      const { id } = await saveSalesOrder(
        USER,
        orderForm({ partnerId, categoryId: c.categoryId, specId: c.specId, quantity: "5" }),
        db,
      );
      await complete(db, id, partnerId, c.specId);

      expect(await countOpenOrders(db)).toBe(before);
      expect((await listOpenOrders(db)).map((r) => r.id)).not.toContain(id);
      expect((await getOrderBoard(db)).rows.map((r) => r.specId)).not.toContain(c.specId);
      expect((await getSalesOrder(id, db))?.completedSalesDocumentId).not.toBeNull();
      await expect(
        saveSalesOrder(USER, orderForm({ id, partnerId, categoryId: c.categoryId, specId: c.specId }), db),
      ).rejects.toThrow(ORDER_COMPLETED_MESSAGE);
      await expect(deleteSalesOrder(USER, id, db)).rejects.toThrow(ORDER_COMPLETED_MESSAGE);
    }));

  it("一覧は予定日の早い順、予定日なしは最後、同じなら作った順", () =>
    withRollback(async (db) => {
      const c = await seedCategory(db);
      const partnerId = await customer(db);
      const save = async (dueDate: string, createdAt: string) => {
        const { id } = await saveSalesOrder(
          USER,
          orderForm({ partnerId, categoryId: c.categoryId, specId: c.specId, dueDate }),
          db,
        );
        await db
          .update(salesOrders)
          .set({ createdAt: new Date(createdAt) })
          .where(eq(salesOrders.id, id));
        return id;
      };
      const none = await save("", "2090-01-01T00:00:00Z");
      const late = await save("2090-02-01", "2090-01-01T00:00:00Z");
      const early2 = await save("2090-01-10", "2090-01-02T00:00:00Z");
      const early1 = await save("2090-01-10", "2090-01-01T00:00:00Z");
      const mine = (await listOpenOrders(db)).map((r) => r.id).filter((x) => [none, late, early1, early2].includes(x));
      expect(mine).toEqual([early1, early2, late, none]);
    }));

  it("ボード: 仕入先で分ける区分は仕入先を足した在庫。在庫管理 OFF は「—」。数量未定は件数だけ", () =>
    withRollback(async (db) => {
      const split = await seedCategory(db, { splitInventoryBySupplier: true });
      const off = await seedCategory(db, { tracksInventory: false });
      const partnerId = await customer(db);
      const supplierA = await seedPartner(db);
      const supplierB = await seedPartner(db);
      await invPurchase(db, { partnerId: supplierA, date: "2090-01-10", createdAt: "2090-01-10T00:00:00Z" }, [
        { specId: split.specId, quantity: "200" },
      ]);
      await invPurchase(db, { partnerId: supplierB, date: "2090-01-10", createdAt: "2090-01-10T00:00:00Z" }, [
        { specId: split.specId, quantity: "300" },
      ]);
      const save = (c: { categoryId: string; specId: string }, quantity: string) =>
        saveSalesOrder(USER, orderForm({ partnerId, categoryId: c.categoryId, specId: c.specId, quantity }), db);
      const undecidedBefore = (await getOrderBoard(db)).undecided;
      await save(split, "300");
      await save(split, "500");
      await save(off, "10");
      await save(off, "");

      const board = await getOrderBoard(db);
      expect(board.undecided).toBe(undecidedBefore + 1);
      const row = board.rows.find((r) => r.specId === split.specId)!;
      expect(boardRowText(row)).toEqual({
        ordered: expect.stringMatching(/^800\.0単位T-/),
        onHand: expect.stringMatching(/^500\.0単位T-/),
        shortage: expect.stringMatching(/^300\.0単位T-/),
      });
      const offRow = board.rows.find((r) => r.specId === off.specId)!;
      expect(boardRowText(offRow)).toMatchObject({ onHand: "—", shortage: "—" });
    }));
});
