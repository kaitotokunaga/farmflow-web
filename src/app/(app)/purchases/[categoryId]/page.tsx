// 責務: 仕入の一覧（区分ごと）。URL の条件を検証して読み、表示は機能の部品に任せる
import { notFound } from "next/navigation";

import { todayJst } from "@/core/date-only";
import { Id } from "@/core/id";
import {
  listPurchaseCategories,
  listPurchaseDocuments,
  listPurchaseLines,
  listPurchaseSuppliers,
  parseListFilter,
  PurchaseList,
} from "@/features/purchases";
import { requireUser } from "@/platform/auth/require-user";

export default async function PurchasesPage({ params, searchParams }: PageProps<"/purchases/[categoryId]">) {
  await requireUser();
  const [{ categoryId: rawCategoryId }, query] = await Promise.all([params, searchParams]);
  const categoryId = Id.safeParse(rawCategoryId).data;
  if (!categoryId) notFound();
  const category = (await listPurchaseCategories()).find((c) => c.id === categoryId);
  if (!category) notFound();
  const today = todayJst(new Date());
  const filter = parseListFilter(query, today);
  const [page, suppliers] = await Promise.all([
    filter.view === "documents"
      ? listPurchaseDocuments(categoryId, filter).then((p) => ({ view: "documents" as const, ...p }))
      : listPurchaseLines(categoryId, filter).then((p) => ({ view: "lines" as const, ...p })),
    listPurchaseSuppliers(),
  ]);
  return <PurchaseList categoryId={categoryId} today={today} filter={filter} suppliers={suppliers} page={page} />;
}
