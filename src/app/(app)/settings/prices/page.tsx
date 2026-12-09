// 責務: 設定 › 単価（規格の単価の改定の表。区分は ?category、停止中は ?suspended=1）
import { Id } from "@/core/id";
import { getPriceTable, PriceTable } from "@/features/masters";
import { requireUser } from "@/platform/auth/require-user";

import {
  createPriceRevisionAction,
  removePriceRevisionAction,
  savePriceCellsAction,
  updatePriceRevisionAction,
} from "./actions";

export default async function PricesPage({ searchParams }: PageProps<"/settings/prices">) {
  await requireUser();
  const { category, suspended } = await searchParams;
  const categoryId = typeof category === "string" && Id.safeParse(category).success ? category : null;
  const includeSuspended = suspended === "1";
  const data = await getPriceTable({ categoryId, includeSuspended });
  return (
    <PriceTable
      // 絞り込みや改定が変わったら入力の状態を作り直す
      key={`${categoryId}:${includeSuspended}:${data.revisions.map((r) => `${r.id}.${r.version}`).join(",")}`}
      data={data}
      categoryId={categoryId}
      includeSuspended={includeSuspended}
      create={createPriceRevisionAction}
      update={updatePriceRevisionAction}
      remove={removePriceRevisionAction}
      save={savePriceCellsAction}
    />
  );
}
