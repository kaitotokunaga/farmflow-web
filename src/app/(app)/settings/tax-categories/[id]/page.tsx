// 責務: 設定 › 消費税の詳細（税率区分・消費税率の世代・停止／再開・作業中の確認）
import { notFound } from "next/navigation";

import { leavePresenceAction, touchPresenceAction } from "@/app/(app)/presence-actions";
import { todayJst } from "@/core/date-only";
import { Id } from "@/core/id";
import { EditPresence, getTaxCategory, TaxCategoryDetail } from "@/features/masters";
import { requireUser } from "@/platform/auth/require-user";

import {
  addTaxRateAction,
  removeTaxRateAction,
  setTaxCategorySuspendedAction,
  updateTaxCategoryAction,
  updateTaxRateAction,
} from "../actions";

export default async function TaxCategoryDetailPage({ params }: PageProps<"/settings/tax-categories/[id]">) {
  await requireUser();
  const { id } = await params;
  if (!Id.safeParse(id).success) notFound();
  const today = todayJst(new Date());
  const detail = await getTaxCategory(id, today);
  if (!detail) notFound();
  return (
    <>
      <TaxCategoryDetail
        key={`${detail.id}:${detail.version}`}
        detail={detail}
        today={today}
        update={updateTaxCategoryAction}
        setSuspended={setTaxCategorySuspendedAction}
        addRate={addTaxRateAction}
        updateRate={updateTaxRateAction}
        removeRate={removeTaxRateAction}
      />
      <EditPresence
        target={{ targetType: "tax_category", targetId: detail.id }}
        touch={touchPresenceAction}
        leave={leavePresenceAction}
        backHref="/settings/tax-categories"
      />
    </>
  );
}
