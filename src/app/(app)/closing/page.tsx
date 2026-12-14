// 責務: 締め待ち。URL の条件を検証して読み、表示は機能の部品に任せる
import { todayJst } from "@/core/date-only";
import { listPendingClose, parseClosingQuery, PendingClose } from "@/features/settlements";
import { requireUser } from "@/platform/auth/require-user";

import { autoCreateSettlementUnitsAction, countUnpricedLinesAction } from "@/app/(app)/settlement-actions";

export default async function ClosingPage({ searchParams }: PageProps<"/closing">) {
  await requireUser();
  const today = todayJst(new Date());
  const query = parseClosingQuery(await searchParams, today);
  const data = await listPendingClose(query);
  return (
    <PendingClose
      query={query}
      today={today}
      data={data}
      autoCreate={autoCreateSettlementUnitsAction}
      countUnpriced={countUnpricedLinesAction}
    />
  );
}
