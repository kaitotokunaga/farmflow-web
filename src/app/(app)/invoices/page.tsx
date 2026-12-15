// 責務: 請求一覧。URL の条件を検証して読み、表示は機能の部品に任せる
import { todayJst } from "@/core/date-only";
import {
  getSettlementSummary,
  listSettlementPartners,
  listSettlementUnits,
  parseSettlementListFilter,
  SettlementList,
} from "@/features/settlements";
import { requireUser } from "@/platform/auth/require-user";

import { postCashAction, setDeliveryStatusAction } from "@/app/(app)/settlement-actions";

export default async function InvoicesPage({ searchParams }: PageProps<"/invoices">) {
  await requireUser();
  const today = todayJst(new Date());
  const filter = parseSettlementListFilter(await searchParams, today);
  const [list, summary, partners] = await Promise.all([
    listSettlementUnits("receivable", filter),
    getSettlementSummary("receivable", today),
    listSettlementPartners("receivable"),
  ]);
  return (
    <SettlementList
      side="receivable"
      today={today}
      filter={filter}
      partners={partners}
      rows={list.rows}
      hasNext={list.hasNext}
      summary={summary}
      setDelivery={setDeliveryStatusAction}
      postCash={postCashAction}
    />
  );
}
