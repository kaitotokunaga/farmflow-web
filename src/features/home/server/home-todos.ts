// 責務: ホーム（やること）の読み取り。数字は押した先の画面と同じ読み取り（各機能の入口）から作り、buildTodoItems で行にする。ホーム専用の条件の SQL は書かない（設計 §2）
import "server-only";

import { ALL_PERIOD } from "@/core/list-query";
import type { DateOnly } from "@/core/primitives";
import { listInventoryCards } from "@/features/inventory";
import { listPartnerSummaries } from "@/features/partners";
import { listPurchaseCategories, listPurchaseDocuments } from "@/features/purchases";
import { listSalesDocuments } from "@/features/sales";
import { countSettlementUnitsByStatus, listPendingClose, listSettlementBoard } from "@/features/settlements";
import { getDb, type Db } from "@/platform/db/client";

import { buildTodoItems, type TodoItem } from "../rules/todo";

const LIST = { ...ALL_PERIOD, view: "documents", settled: null, unpriced: false, q: "", page: 1 } as const;

async function readPurchases(db: Db) {
  const categories = await listPurchaseCategories(db);
  const count = (categoryId: string, f: { weight: "unconfirmed" | null; unpriced: boolean }) =>
    listPurchaseDocuments(categoryId, { ...LIST, partnerId: null, ...f }, db).then((p) => p.summary.count);
  return Promise.all(
    categories.map(async (c) => {
      const [unconfirmedWeight, unpriced] = await Promise.all([
        count(c.id, { weight: "unconfirmed", unpriced: false }),
        count(c.id, { weight: null, unpriced: true }),
      ]);
      return { categoryId: c.id, categoryName: c.name, unconfirmedWeight, unpriced };
    }),
  );
}

export async function readHomeTodos(today: DateOnly, db: Db = getDb()): Promise<TodoItem[]> {
  const pending = (side: "receivable" | "payable") =>
    listPendingClose({ side, from: ALL_PERIOD.from, to: today }, db).then((d) => d.rows);
  const [pendingR, pendingP, board, unitR, unitP, purchases, sales, cards, partners] = await Promise.all([
    pending("receivable"),
    pending("payable"),
    listSettlementBoard(db),
    countSettlementUnitsByStatus("receivable", db),
    countSettlementUnitsByStatus("payable", db),
    readPurchases(db),
    listSalesDocuments({ ...LIST, customerId: null, shipping: "pending" }, db),
    listInventoryCards(
      { mode: "item", supplierId: null, categoryId: null, itemId: null, specId: null, status: null, q: "" },
      db,
    ),
    listPartnerSummaries({ partnerId: null, purchase: "all", sales: "all", q: "" }, db),
  ]);
  const stock = (s: "negative" | "low" | "over") => cards.filter((c) => c.status === s).length;
  const unapplied = (key: "depositBalance" | "prepaidBalance") => {
    const rows = partners.filter((p) => p[key] > 0);
    return { count: rows.length, total: rows.reduce((a, p) => a + p[key], 0) };
  };
  return buildTodoItems(
    {
      pending: { receivable: pendingR, payable: pendingP },
      board,
      unitStatus: { receivable: unitR, payable: unitP },
      purchases,
      unshippedSales: sales.summary.count,
      stock: { negative: stock("negative"), low: stock("low"), over: stock("over") },
      unapplied: { deposit: unapplied("depositBalance"), prepaid: unapplied("prepaidBalance") },
    },
    today,
  );
}
