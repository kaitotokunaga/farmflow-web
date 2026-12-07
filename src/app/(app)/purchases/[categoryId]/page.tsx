// 責務: 仕入の一覧（区分ごと）。URL の条件を検証して読み、表示は機能の部品に任せる
import { notFound } from "next/navigation";

import { todayJst } from "@/core/date-only";
import { listPurchaseCategories, listPurchaseDocuments, parseListFilter, PurchaseList } from "@/features/purchases";
import { requireUser } from "@/platform/auth/require-user";

export default async function PurchasesPage({ params, searchParams }: PageProps<"/purchases/[categoryId]">) {
  await requireUser();
  const [{ categoryId }, query] = await Promise.all([params, searchParams]);
  const category = (await listPurchaseCategories()).find((c) => c.id === categoryId);
  if (!category) notFound();
  const filter = parseListFilter(query, todayJst(new Date()));
  const { rows, hasNext } = await listPurchaseDocuments(categoryId, filter);
  return <PurchaseList categoryId={categoryId} page={filter.page} hasNext={hasNext} rows={rows} />;
}
