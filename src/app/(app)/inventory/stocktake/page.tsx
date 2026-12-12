// 責務: まとめて棚卸のページ。URL の区分・品目・キーワードで残の行を読み、表示と入力は機能の部品に任せる（記録の Action を渡す）
import {
  BulkStocktakePage,
  getInventoryFilterOptions,
  listStocktakeRows,
  parseInventoryQuery,
} from "@/features/inventory";
import { requireUser } from "@/platform/auth/require-user";

import { recordStocktakesAction } from "../actions";

export default async function Page({ searchParams }: PageProps<"/inventory/stocktake">) {
  await requireUser();
  const { filter } = parseInventoryQuery(await searchParams);
  const [rows, options] = await Promise.all([
    listStocktakeRows({ categoryId: filter.categoryId, itemId: filter.itemId, keyword: filter.q }),
    getInventoryFilterOptions(),
  ]);
  // 十進数はクラスのまま画面へ渡せないので文字列にする
  const view = rows.map((r) => ({
    ...r,
    quantity: r.quantity.toKey(),
    aux: r.aux.map((a) => ({ ...a, quantity: a.quantity.toKey() })),
  }));
  return <BulkStocktakePage filter={filter} rows={view} options={options} record={recordStocktakesAction} />;
}
