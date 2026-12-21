// 責務: 受注（販売の下書き）の保存・削除・読み出し・一覧・件数と、受注ボードの不足の表。設計 2026-12-20-sales-orders §4.2–§4.6
import "server-only";

import { and, asc, count, eq, inArray, isNull, sql } from "drizzle-orm";

import { Decimal } from "@/core/decimal";
import { getDb, type Db } from "@/platform/db/client";
import { inventoryBalances, itemCategories, items, partners, salesOrders, specs, units } from "@/platform/db/schema";
import { BusinessError, notFound } from "@/platform/errors";
import { runInTransaction } from "@/platform/tx/run-in-transaction";

import { buildOrderBoard, type BoardRow } from "../rules/order-board";
import { ORDER_COMPLETED_MESSAGE, orderQuantityText, type SaveSalesOrderInput } from "../rules/sales-order";
import { listSalesCategories, salesSpecOrder, selectableCustomer, selectableSalesSpec } from "./sales-forms";
import { specTitle } from "./sales-list";

const open = isNull(salesOrders.completedSalesDocumentId);
const decimalOrNull = (s: string | null) => (s === null ? null : Decimal.parse(s));

/** 開いている受注の行をロックして返す。消えた・済みは ORDER_COMPLETED_MESSAGE（販売にする保存も最初にこれを取る） */
export async function lockOpenOrder(tx: Db, id: string) {
  const [order] = await tx.select().from(salesOrders).where(eq(salesOrders.id, id)).for("update");
  if (!order || order.completedSalesDocumentId !== null)
    throw new BusinessError("rule_violation", ORDER_COMPLETED_MESSAGE);
  return order;
}

/** 選べるのは販売の新規と同じもの。停止したものも今の受注の値なら選べたまま。規格はその区分のもの */
export async function saveSalesOrder(
  userId: string,
  input: SaveSalesOrderInput,
  db: Db = getDb(),
): Promise<{ id: string }> {
  return runInTransaction(db, userId, async (tx) => {
    const stored = input.id === null ? null : await lockOpenOrder(tx, input.id);

    const [partner] = await tx
      .select({ selectable: sql<boolean>`${selectableCustomer}` })
      .from(partners)
      .where(eq(partners.id, input.partnerId));
    if (!partner || (!partner.selectable && stored?.partnerId !== input.partnerId)) throw notFound();

    const [spec] = await tx
      .select({ categoryId: items.categoryId, selectable: sql<boolean>`${selectableSalesSpec}` })
      .from(specs)
      .innerJoin(items, eq(items.id, specs.itemId))
      .innerJoin(itemCategories, eq(itemCategories.id, items.categoryId))
      .where(eq(specs.id, input.specId));
    if (!spec || spec.categoryId !== input.categoryId) throw notFound();
    // 規格が選べれば区分も選べる。停止した値は今の受注の規格・区分のときだけ通す
    if (!spec.selectable && (stored?.specId !== input.specId || stored.categoryId !== input.categoryId))
      throw notFound();

    const values = {
      partnerId: input.partnerId,
      categoryId: input.categoryId,
      specId: input.specId,
      quantity: input.quantity?.toString() ?? null,
      dueDate: input.dueDate,
      memo: input.memo.trim() ? input.memo : null,
    };
    if (stored) {
      await tx.update(salesOrders).set(values).where(eq(salesOrders.id, stored.id));
      return { id: stored.id };
    }
    const [row] = await tx.insert(salesOrders).values(values).returning({ id: salesOrders.id });
    return row;
  });
}

/** 物理削除。済みは販売の元として残す */
export async function deleteSalesOrder(userId: string, id: string, db: Db = getDb()): Promise<void> {
  await runInTransaction(db, userId, async (tx) => {
    const deleted = await tx
      .delete(salesOrders)
      .where(and(eq(salesOrders.id, id), open))
      .returning({ id: salesOrders.id });
    if (deleted.length > 0) return;
    const [left] = await tx.select({ id: salesOrders.id }).from(salesOrders).where(eq(salesOrders.id, id));
    throw left ? new BusinessError("rule_violation", ORDER_COMPLETED_MESSAGE) : notFound();
  });
}

type SalesOrderValues = {
  id: string;
  partnerId: string;
  categoryId: string;
  specId: string;
  quantity: string;
  dueDate: string | null;
  memo: string;
  completedSalesDocumentId: string | null;
};

/** 受注の入力の値（数量は十進数の文字列、空は数量未定）を渡した id の順に。済みも返す。無い id は null */
export async function getSalesOrders(ids: readonly string[], db: Db = getDb()): Promise<(SalesOrderValues | null)[]> {
  const rows =
    ids.length === 0
      ? []
      : await db
          .select()
          .from(salesOrders)
          .where(inArray(salesOrders.id, [...ids]));
  return ids.map((id) => {
    // DB は uuid を小文字で返す。URL などから来た大文字の id もここで同じに扱う
    const o = rows.find((r) => r.id === id.toLowerCase());
    if (!o) return null;
    return {
      id: o.id,
      partnerId: o.partnerId,
      categoryId: o.categoryId,
      specId: o.specId,
      quantity: o.quantity === null ? "" : Decimal.parse(o.quantity).toKey(),
      dueDate: o.dueDate,
      memo: o.memo ?? "",
      completedSalesDocumentId: o.completedSalesDocumentId,
    };
  });
}

/** 受注 1 件の入力の値。無ければ null */
export const getSalesOrder = async (id: string, db: Db = getDb()) => (await getSalesOrders([id], db))[0];

/** 規格の「品目：規格」と単位に要る列（specs・items・units・item_categories の結合） */
const specLabelFields = {
  specId: specs.id,
  categoryId: items.categoryId,
  itemName: items.name,
  specName: specs.name,
  isBase: specs.isBase,
  usesSpecs: itemCategories.usesSpecs,
  unitName: units.name,
};

/** 受注の入力で選べる値。販売の新規（getSalesForm(null)）と同じ集合を、要る列だけ軽く読む */
export async function getOrderFormOptions(db: Db = getDb()): Promise<{
  customers: { id: string; name: string }[];
  categories: { id: string; name: string }[];
  specs: { id: string; categoryId: string; label: string; unitName: string }[];
}> {
  const customers = await db
    .select({ id: partners.id, name: partners.name })
    .from(partners)
    .where(selectableCustomer)
    .orderBy(asc(partners.name));
  const specRows = await db
    .select(specLabelFields)
    .from(specs)
    .innerJoin(items, eq(items.id, specs.itemId))
    .innerJoin(units, eq(units.id, items.unitId))
    .innerJoin(itemCategories, eq(itemCategories.id, items.categoryId))
    .where(selectableSalesSpec)
    .orderBy(...salesSpecOrder);
  return {
    customers,
    categories: await listSalesCategories(db),
    specs: specRows.map((s) => ({ id: s.specId, categoryId: s.categoryId, label: specTitle(s), unitName: s.unitName })),
  };
}

/** 開いている受注と、その規格の表示に要るもの（停止した区分・品目・規格もそのまま） */
const openOrdersWithSpec = (db: Db) =>
  db
    .select({
      ...specLabelFields,
      id: salesOrders.id,
      quantity: salesOrders.quantity,
      dueDate: salesOrders.dueDate,
      memo: salesOrders.memo,
      createdBy: salesOrders.createdBy,
      partnerId: salesOrders.partnerId,
      partnerName: partners.name,
      tracksInventory: itemCategories.tracksInventory,
    })
    .from(salesOrders)
    .innerJoin(partners, eq(partners.id, salesOrders.partnerId))
    .innerJoin(specs, eq(specs.id, salesOrders.specId))
    .innerJoin(items, eq(items.id, specs.itemId))
    .innerJoin(units, eq(units.id, items.unitId))
    .innerJoin(itemCategories, eq(itemCategories.id, items.categoryId))
    .where(open);

export type OpenOrderRow = {
  id: string;
  dueDate: string | null;
  /** まとめて販売にできるか（同じ得意先か）を一覧で見る */
  partnerId: string;
  partnerName: string;
  label: string;
  quantityText: string;
  memo: string | null;
  createdBy: string | null;
};

/** 開いている受注を予定日の早い順（予定日なしは最後）、同じなら作った順 */
export async function listOpenOrders(db: Db = getDb()): Promise<OpenOrderRow[]> {
  const rows = await openOrdersWithSpec(db).orderBy(
    sql`${salesOrders.dueDate} ASC NULLS LAST`,
    asc(salesOrders.createdAt),
    asc(salesOrders.id),
  );
  return rows.map((r) => ({
    id: r.id,
    dueDate: r.dueDate,
    partnerId: r.partnerId,
    partnerName: r.partnerName,
    label: specTitle(r),
    quantityText: orderQuantityText(decimalOrNull(r.quantity), r.unitName),
    memo: r.memo,
    createdBy: r.createdBy,
  }));
}

/** 不足の表。今あるは在庫ビューを規格ごとに足した数（仕入先で分ける区分は仕入先を足す） */
export async function getOrderBoard(db: Db = getDb()): Promise<{ rows: BoardRow[]; undecided: number }> {
  const orders = await openOrdersWithSpec(db).orderBy(...salesSpecOrder, asc(salesOrders.id));
  const specIds = [...new Set(orders.map((o) => o.specId))];
  const stock =
    specIds.length === 0
      ? []
      : await db
          .select({ specId: inventoryBalances.specId, quantity: sql<string>`sum(${inventoryBalances.quantity})` })
          .from(inventoryBalances)
          .where(inArray(inventoryBalances.specId, specIds))
          .groupBy(inventoryBalances.specId);
  return buildOrderBoard(
    orders.map((o) => ({
      specId: o.specId,
      label: specTitle(o),
      unitName: o.unitName,
      tracksInventory: o.tracksInventory,
      quantity: decimalOrNull(o.quantity),
    })),
    new Map(stock.map((s) => [s.specId, Decimal.parse(s.quantity)])),
  );
}

export async function countOpenOrders(db: Db = getDb()): Promise<number> {
  const [r] = await db.select({ n: count() }).from(salesOrders).where(open);
  return r.n;
}
