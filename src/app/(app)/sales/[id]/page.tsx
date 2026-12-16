// 責務: 販売の詳細（編集・読むだけ・削除・出荷の切替）と作業中の確認。?line= はその明細の紐づけを目立たせる。値を読み、画面は機能の部品に任せる
import { notFound } from "next/navigation";

import { leavePresenceAction, touchPresenceAction } from "@/app/(app)/presence-actions";
import { todayJst } from "@/core/date-only";
import { Id } from "@/core/id";
import { EditPresence } from "@/features/masters";
import { EXCESS_OFFSET_WARNING, statusResetWarningCopy } from "@/features/settlements";
import { getSalesForm, parseSalesListFilter, SalesForm, toSalesListQuery } from "@/features/sales";
import { requireUser } from "@/platform/auth/require-user";

import { deleteSalesAction, listAllocationCandidatesAction, saveSalesAction, setShippingAction } from "../actions";

export default async function SalesDetailPage({ params, searchParams }: PageProps<"/sales/[id]">) {
  await requireUser();
  const [{ id }, query] = await Promise.all([params, searchParams]);
  if (!Id.safeParse(id).success) notFound();
  const data = await getSalesForm(id);
  if (!data?.document) notFound();
  const line = Id.safeParse(query.line);
  // 一覧の条件は生のまま使わず、検証して作り直す
  const today = todayJst(new Date());
  const list = typeof query.list === "string" ? query.list : "";
  const listQuery = toSalesListQuery(parseSalesListFilter(Object.fromEntries(new URLSearchParams(list)), today), today);
  return (
    <>
      <SalesForm
        data={data}
        today={today}
        save={saveSalesAction}
        remove={deleteSalesAction}
        setShipping={setShippingAction}
        listCandidates={listAllocationCandidatesAction}
        focusLineId={line.success ? line.data : null}
        listQuery={listQuery}
        statusResetCopy={data.document.statusResetWarning ? statusResetWarningCopy("receivable") : null}
        excessOffsetCopy={EXCESS_OFFSET_WARNING}
      />
      <EditPresence
        target={{ targetType: "sales", targetId: id }}
        touch={touchPresenceAction}
        leave={leavePresenceAction}
        backHref={`/sales${listQuery ? `?${listQuery}` : ""}`}
      />
    </>
  );
}
