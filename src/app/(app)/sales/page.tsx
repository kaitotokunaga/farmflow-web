// 責務: 販売の一覧。URL の条件を検証して読み、表示は機能の部品に任せる
import { todayJst } from "@/core/date-only";
import {
  listSalesCustomers,
  listSalesDocuments,
  listSalesLines,
  parseSalesListFilter,
  SalesList,
} from "@/features/sales";
import { requireUser } from "@/platform/auth/require-user";

import { setShippingAction } from "./actions";

export default async function SalesPage({ searchParams }: PageProps<"/sales">) {
  await requireUser();
  const today = todayJst(new Date());
  const filter = parseSalesListFilter(await searchParams, today);
  const [page, customers] = await Promise.all([
    filter.view === "documents"
      ? listSalesDocuments(filter).then((p) => ({ view: "documents" as const, ...p }))
      : listSalesLines(filter).then((p) => ({ view: "lines" as const, ...p })),
    listSalesCustomers(),
  ]);
  return <SalesList today={today} filter={filter} customers={customers} page={page} setShipping={setShippingAction} />;
}
