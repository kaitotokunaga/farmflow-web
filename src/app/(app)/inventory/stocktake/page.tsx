// 責務: まとめて棚卸のページ。URL の区分・品目・キーワードで残の行を読み、表示と入力は機能の部品に任せる（記録の Action を渡す）
import {
  BulkStocktakePage,
  bulkStocktakeRowView,
  getInventoryFilterOptions,
  listStocktakeRows,
  parseInventoryQuery,
} from "@/features/inventory";
import { requireUser } from "@/platform/auth/require-user";

import { listStocktakeRowsByKeysAction, recordStocktakesAction } from "../actions";

export default async function Page({ searchParams }: PageProps<"/inventory/stocktake">) {
  await requireUser();
  const { filter } = parseInventoryQuery(await searchParams);
  const [rows, options] = await Promise.all([
    listStocktakeRows({ categoryId: filter.categoryId, itemId: filter.itemId, keyword: filter.q }),
    getInventoryFilterOptions(),
  ]);
  return (
    <BulkStocktakePage
      filter={filter}
      rows={rows.map(bulkStocktakeRowView)}
      options={options}
      record={recordStocktakesAction}
      reread={listStocktakeRowsByKeysAction}
    />
  );
}
