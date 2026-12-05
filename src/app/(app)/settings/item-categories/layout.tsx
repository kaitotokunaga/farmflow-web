// 責務: 設定 › 区分の枠。左に一覧＋新規、右に詳細（子のページ）
import { ItemCategoryCreateDialog, listItemCategories, MasterList, MasterSplit } from "@/features/masters";
import { requireUser } from "@/platform/auth/require-user";

import { createItemCategoryAction, reorderItemCategoriesAction } from "./actions";

export default async function ItemCategoriesLayout({ children }: LayoutProps<"/settings/item-categories">) {
  await requireUser();
  const categories = await listItemCategories();
  return (
    <MasterSplit
      list={
        <MasterList
          items={categories}
          basePath="/settings/item-categories"
          createButton={<ItemCategoryCreateDialog create={createItemCategoryAction} />}
          onReorder={reorderItemCategoriesAction}
        />
      }
    >
      {children}
    </MasterSplit>
  );
}
