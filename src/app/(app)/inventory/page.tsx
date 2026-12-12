// 責務: 在庫のカード一覧と在庫変化ログ。URL の条件を検証して読み、表示は機能の部品に任せる（棚卸・閾値の Action を渡す）
import {
  getInventoryFilterOptions,
  getInventoryLog,
  InventoryPage,
  listInventoryCards,
  parseInventoryQuery,
} from "@/features/inventory";
import { requireUser } from "@/platform/auth/require-user";

import {
  deleteStocktakeAction,
  getStocktakeAction,
  getStocktakeBeforeAction,
  recordStocktakesAction,
  setStockThresholdAction,
  updateStocktakeAction,
} from "./actions";

const actions = {
  before: getStocktakeBeforeAction,
  record: recordStocktakesAction,
  get: getStocktakeAction,
  update: updateStocktakeAction,
  remove: deleteStocktakeAction,
  setThreshold: setStockThresholdAction,
};

export default async function Page({ searchParams }: PageProps<"/inventory">) {
  await requireUser();
  const { filter, log } = parseInventoryQuery(await searchParams);
  const [cards, options, logData] = await Promise.all([
    listInventoryCards(filter),
    getInventoryFilterOptions(),
    log ? getInventoryLog(log) : null,
  ]);
  return (
    <InventoryPage filter={filter} cards={cards} options={options} log={log} logData={logData} actions={actions} />
  );
}
