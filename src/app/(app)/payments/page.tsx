// 責務: 支払一覧。URL の条件を検証して読み、表示は機能の部品に任せる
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

export default async function PaymentsPage({ searchParams }: PageProps<"/payments">) {
  await requireUser();
  const today = todayJst(new Date());
  const filter = parseSettlementListFilter(await searchParams, today);
  const [list, summary, partners] = await Promise.all([
    listSettlementUnits("payable", filter),
    getSettlementSummary("payable", today),
    listSettlementPartners("payable"),
  ]);
  return (
    <SettlementList
      side="payable"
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
