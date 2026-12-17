// 責務: お金 › 精算。URL の取引先を検証して表と開いた取引先を読み、表示は機能の部品に任せる
import { todayJst } from "@/core/date-only";
import { getSettlementBoardPartner, listSettlementBoard, parseSettleQuery, SettleBoard } from "@/features/settlements";
import { requireUser } from "@/platform/auth/require-user";

import { settlePartnerAction } from "@/app/(app)/settlement-actions";

export default async function SettlePage({ searchParams }: PageProps<"/settle">) {
  await requireUser();
  const { partnerId } = parseSettleQuery(await searchParams);
  const [rows, partner] = await Promise.all([
    listSettlementBoard(),
    partnerId ? getSettlementBoardPartner(partnerId) : null,
  ]);
  return <SettleBoard rows={rows} partner={partner} today={todayJst(new Date())} settle={settlePartnerAction} />;
}
