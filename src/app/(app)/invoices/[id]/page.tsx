// 責務: 請求の詳細（編集・削除・交付の切替）と作業中の確認。値を読み、画面は機能の部品に任せる
import { notFound } from "next/navigation";

import { leavePresenceAction, touchPresenceAction } from "@/app/(app)/presence-actions";
import { todayJst } from "@/core/date-only";
import { Id } from "@/core/id";
import { EditPresence } from "@/features/masters";
import {
  getSettlementForm,
  parseSettlementListFilter,
  SettlementForm,
  toSettlementListQuery,
} from "@/features/settlements";
import { requireUser } from "@/platform/auth/require-user";

import {
  applyPartnerBalanceAction,
  cancelOffsetAction,
  deleteSettlementUnitAction,
  importCarryoversAction,
  listSettlementCandidatesAction,
  postCashAction,
  savePrintLayoutAction,
  saveSettlementUnitAction,
  selectOffsetsAction,
  setDeliveryStatusAction,
} from "@/app/(app)/settlement-actions";

export default async function InvoiceDetailPage({ params, searchParams }: PageProps<"/invoices/[id]">) {
  await requireUser();
  const [{ id }, query] = await Promise.all([params, searchParams]);
  if (!Id.safeParse(id).success) notFound();
  const data = await getSettlementForm("receivable", id);
  if (!data?.unit) notFound();
  // 一覧の条件は生のまま使わず、検証して作り直す
  const today = todayJst(new Date());
  const list = typeof query.list === "string" ? query.list : "";
  const listQuery = toSettlementListQuery(
    parseSettlementListFilter(Object.fromEntries(new URLSearchParams(list)), today),
    today,
  );
  return (
    <>
      <SettlementForm
        data={data}
        today={today}
        save={saveSettlementUnitAction}
        remove={deleteSettlementUnitAction}
        setDelivery={setDeliveryStatusAction}
        listCandidates={listSettlementCandidatesAction}
        postCash={postCashAction}
        applyBalance={applyPartnerBalanceAction}
        selectOffsets={selectOffsetsAction}
        cancelOffset={cancelOffsetAction}
        importCarryovers={importCarryoversAction}
        savePrintLayout={savePrintLayoutAction}
        listQuery={listQuery}
      />
      <EditPresence
        target={{ targetType: "settlement_unit", targetId: id }}
        touch={touchPresenceAction}
        leave={leavePresenceAction}
        backHref={`/invoices${listQuery ? `?${listQuery}` : ""}`}
      />
    </>
  );
}
