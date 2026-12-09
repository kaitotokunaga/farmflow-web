// 責務: 下書きをクイック仕入で続ける。区分は下書きの区分で固定（仕上げはサーバーが区分の一致を求める）。停止された値は外して選び直しを促す（F-030 仮決定 B）
import { notFound, redirect } from "next/navigation";

import { Id } from "@/core/id";
import {
  draftOpenState,
  dropUnselectable,
  getPurchaseDraft,
  getQuickPurchaseData,
  listPurchaseCategories,
  QuickPurchaseForm,
} from "@/features/purchases";
import { requireUser } from "@/platform/auth/require-user";

import { savePurchaseAction } from "../../../[categoryId]/actions";
import { savePurchaseDraftAction } from "../../actions";

export default async function DraftQuickPage({ params }: PageProps<"/purchases/drafts/[id]/quick">) {
  await requireUser();
  const { id } = await params;
  if (!Id.safeParse(id).success) notFound();
  const [draft, categories] = await Promise.all([getPurchaseDraft(id), listPurchaseCategories()]);
  // 仕上げ済み・削除済み（設計 §4.3）、区分の停止（F-030 の広げ）は一覧へ戻して文言を出す
  const state = draftOpenState(draft, categories);
  if (!draft || state !== "open") redirect(`/purchases/drafts?${state}=1`);
  const data = await getQuickPurchaseData(draft.categoryId);
  const { messages, ...initial } = data.form ? dropUnselectable(draft, data.form) : { ...draft, messages: [] };
  return (
    <QuickPurchaseForm
      data={data}
      initial={initial}
      notices={messages}
      saveDraft={savePurchaseDraftAction}
      savePurchase={savePurchaseAction}
    />
  );
}
