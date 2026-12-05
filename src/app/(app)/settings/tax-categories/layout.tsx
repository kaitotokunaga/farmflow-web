// 責務: 設定 › 消費税の枠。左に税率区分の一覧＋新規（検索なし・並べ替えあり。WinUI 版と同じ）、右に詳細
import { todayJst } from "@/core/date-only";
import { listTaxCategories, MasterList, MasterSplit, TaxCategoryCreateDialog } from "@/features/masters";
import { requireUser } from "@/platform/auth/require-user";

import { createTaxCategoryAction, reorderTaxCategoriesAction } from "./actions";

export default async function TaxCategoriesLayout({ children }: LayoutProps<"/settings/tax-categories">) {
  await requireUser();
  const categories = await listTaxCategories(todayJst(new Date()));
  return (
    <MasterSplit
      list={
        <MasterList
          items={categories}
          basePath="/settings/tax-categories"
          searchable={false}
          createButton={<TaxCategoryCreateDialog create={createTaxCategoryAction} />}
          onReorder={reorderTaxCategoriesAction}
        />
      }
    >
      {children}
    </MasterSplit>
  );
}
