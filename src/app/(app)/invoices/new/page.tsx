// 責務: 請求の新規。値を読み、画面は機能の部品に任せる
import { notFound } from "next/navigation";

import { todayJst } from "@/core/date-only";
import { getSettlementForm, SettlementForm } from "@/features/settlements";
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

export default async function NewInvoicePage() {
  await requireUser();
  const data = await getSettlementForm("receivable", null);
  if (!data) notFound();
  return (
    <SettlementForm
      data={data}
      today={todayJst(new Date())}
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
    />
  );
}
