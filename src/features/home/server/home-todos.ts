// 責務: ホーム（やること）の読み取り。数字は押した先の画面と同じ読み取り（各機能の入口）から作り、buildTodoItems で行にする。ホーム専用の条件の SQL は書かない（設計 §2）
import "server-only";

import type { DateOnly } from "@/core/primitives";
import { listInventoryCards } from "@/features/inventory";
import { listPartnerSummaries, sumPartnerSummaries } from "@/features/partners";
import { countOpenPurchaseDrafts, listPurchaseCategories, listPurchaseDocuments } from "@/features/purchases";
import { countOpenOrders, getOrderBoard, listSalesDocuments } from "@/features/sales";
import { countSettlementUnitsByStatus, listPendingClose, listSettlementBoard } from "@/features/settlements";
import { getDb, type Db } from "@/platform/db/client";

import { buildTodoItems, type TodoItem } from "../rules/todo";
import { HOME_FILTERS } from "./todo-filters";

async function readPurchases(db: Db) {
  const categories = await listPurchaseCategories(db);
  const count = (categoryId: string, f: (typeof HOME_FILTERS)["purchaseWeight" | "purchaseUnpriced"]) =>
    listPurchaseDocuments(categoryId, f, db).then((p) => p.summary.count);
  return Promise.all(
    categories.map(async (c) => {
      const [unconfirmedWeight, unpriced] = await Promise.all([
        count(c.id, HOME_FILTERS.purchaseWeight),
        count(c.id, HOME_FILTERS.purchaseUnpriced),
      ]);
      return { categoryId: c.id, categoryName: c.name, unconfirmedWeight, unpriced };
    }),
  );
}

export async function readHomeTodos(today: DateOnly, db: Db = getDb()): Promise<TodoItem[]> {
  const pending = (side: "receivable" | "payable") =>
    listPendingClose(HOME_FILTERS.closing(side, today), db).then((d) => d.rows);
  const [
    pendingR,
    pendingP,
    board,
    unitR,
    unitP,
    purchases,
    purchaseDrafts,
    openOrders,
    orderBoard,
    sales,
    cards,
    partners,
    totals,
  ] = await Promise.all([
    pending("receivable"),
    pending("payable"),
    listSettlementBoard(db),
    countSettlementUnitsByStatus("receivable", db),
    countSettlementUnitsByStatus("payable", db),
    readPurchases(db),
    countOpenPurchaseDrafts(db),
    countOpenOrders(db),
    getOrderBoard(db),
    listSalesDocuments(HOME_FILTERS.salesUnshipped, db),
    listInventoryCards(HOME_FILTERS.stock(null), db),
    listPartnerSummaries({ partnerId: null, purchase: "all", sales: "all", q: "" }, db),
    sumPartnerSummaries(db),
  ]);
  const stock = (s: "negative" | "low" | "over") => cards.filter((c) => c.status === s).length;
  // 合計は押した先 /partners のカードと同じ値（負の残高の取引先も足す）。件数は残高が正の取引先
  const unapplied = (key: "depositBalance" | "prepaidBalance") => ({
    count: partners.filter((p) => p[key] > 0).length,
    total: totals[key],
  });
  return buildTodoItems(
    {
      pending: { receivable: pendingR, payable: pendingP },
      board,
      unitStatus: { receivable: unitR, payable: unitP },
      purchases,
      purchaseDrafts,
      orders: { open: openOrders, shortage: orderBoard.rows.filter((r) => r.shortage !== null).length },
      unshippedSales: sales.summary.count,
      stock: { negative: stock("negative"), low: stock("low"), over: stock("over") },
      unapplied: { deposit: unapplied("depositBalance"), prepaid: unapplied("prepaidBalance") },
    },
    today,
  );
}
