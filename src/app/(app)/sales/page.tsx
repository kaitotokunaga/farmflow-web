// 責務: 販売の一覧（販売日で 1 か月分）。URL の条件を検証して読み、表示は機能の部品に任せる
import { todayJst } from "@/core/date-only";
import { listSalesDocuments, SalesList } from "@/features/sales";
import { requireUser } from "@/platform/auth/require-user";

export default async function SalesPage({ searchParams }: PageProps<"/sales">) {
  await requireUser();
  const query = await searchParams;
  // 形の合わない条件は既定（当月・1 ページ目）に戻す
  const month =
    typeof query.month === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(query.month)
      ? query.month
      : todayJst(new Date()).slice(0, 7);
  const page = typeof query.page === "string" && /^[1-9]\d{0,5}$/.test(query.page) ? Number(query.page) : 1;
  const { rows, hasNext } = await listSalesDocuments({ month, page });
  return <SalesList month={month} page={page} rows={rows} hasNext={hasNext} />;
}
