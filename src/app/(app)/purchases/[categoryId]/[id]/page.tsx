// 責務: 仕入の詳細（編集・読むだけ・削除）と作業中の確認。値を読み、画面は機能の部品に任せる
import { notFound } from "next/navigation";

import { leavePresenceAction, touchPresenceAction } from "@/app/(app)/presence-actions";
import { todayJst } from "@/core/date-only";
import { Id } from "@/core/id";
import { EditPresence } from "@/features/masters";
import { EXCESS_OFFSET_WARNING, statusResetWarningCopy } from "@/features/settlements";
import { getPurchaseForm, parseListFilter, PurchaseForm, toListQuery } from "@/features/purchases";
import { requireUser } from "@/platform/auth/require-user";

import { confirmInvoiceAction, deletePurchaseAction, savePurchaseAction } from "../actions";

export default async function PurchaseDetailPage({ params, searchParams }: PageProps<"/purchases/[categoryId]/[id]">) {
  await requireUser();
  const [{ categoryId, id }, query] = await Promise.all([params, searchParams]);
  if (!Id.safeParse(categoryId).success || !Id.safeParse(id).success) notFound();
  const data = await getPurchaseForm(categoryId, id);
  if (!data?.document) notFound();
  // 一覧の条件は生のまま使わず、検証して作り直す
  const today = todayJst(new Date());
  const list = typeof query.list === "string" ? query.list : "";
  const listQuery = toListQuery(parseListFilter(Object.fromEntries(new URLSearchParams(list)), today), today);
  return (
    <>
      <PurchaseForm
        data={data}
        today={today}
        save={savePurchaseAction}
        remove={deletePurchaseAction}
        confirmInvoice={confirmInvoiceAction}
        listQuery={listQuery}
        statusResetCopy={data.document.statusResetWarning ? statusResetWarningCopy("payable") : null}
        excessOffsetCopy={EXCESS_OFFSET_WARNING}
      />
      <EditPresence
        target={{ targetType: "purchase", targetId: id }}
        touch={touchPresenceAction}
        leave={leavePresenceAction}
        backHref={`/purchases/${categoryId}${listQuery ? `?${listQuery}` : ""}`}
      />
    </>
  );
}
