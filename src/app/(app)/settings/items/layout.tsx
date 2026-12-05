// 責務: 設定 › 品目の枠。左に区分のコンボ付きの一覧＋新規、右に詳細（子のページ）
import { ItemCategoryFilter, listItemCategoryChoices, listItems, listUnits, MasterSplit } from "@/features/masters";
import { requireUser } from "@/platform/auth/require-user";

import { createItemAction, reorderItemsAction } from "./actions";

export default async function ItemsLayout({ children }: LayoutProps<"/settings/items">) {
  await requireUser();
  const [items, categories, units] = await Promise.all([listItems(), listItemCategoryChoices(), listUnits()]);
  return (
    <MasterSplit
      list={
        <ItemCategoryFilter
          items={items}
          categories={categories}
          units={units.filter((u) => !u.isSuspended).map(({ id, name }) => ({ id, name }))}
          create={createItemAction}
          onReorder={reorderItemsAction}
        />
      }
    >
      {children}
    </MasterSplit>
  );
}
