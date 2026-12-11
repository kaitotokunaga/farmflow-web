// 責務: 販売の一覧。URL の条件を検証して読み、表示は機能の部品に任せる（画面は販売一覧の Task 4 で作り直す）
import { todayJst } from "@/core/date-only";
import { listSalesDocuments, parseSalesListFilter, SalesList } from "@/features/sales";
import { requireUser } from "@/platform/auth/require-user";

export default async function SalesPage({ searchParams }: PageProps<"/sales">) {
  await requireUser();
  const filter = parseSalesListFilter(await searchParams, todayJst(new Date()));
  const { rows, hasNext } = await listSalesDocuments(filter);
  return <SalesList month={filter.from.slice(0, 7)} page={filter.page} rows={rows} hasNext={hasNext} />;
}
