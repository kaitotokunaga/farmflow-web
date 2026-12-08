// 責務: 下書きをクイック仕入で続ける。区分は下書きの区分で固定（仕上げはサーバーが区分の一致を求める）。停止された値は外して選び直しを促す（F-030 仮決定 B）
import { notFound, redirect } from "next/navigation";
import { z } from "zod";

import { dropUnselectable, getPurchaseDraft, getQuickPurchaseData, QuickPurchaseForm } from "@/features/purchases";
import { requireUser } from "@/platform/auth/require-user";

import { savePurchaseAction } from "../../../[categoryId]/actions";
import { savePurchaseDraftAction } from "../../actions";

export default async function DraftQuickPage({ params }: PageProps<"/purchases/drafts/[id]/quick">) {
  await requireUser();
  const { id } = await params;
  if (!z.guid().safeParse(id).success) notFound();
  const draft = await getPurchaseDraft(id);
  // 仕上げ済み・削除済みは一覧へ戻して「この下書きはもう仕上げられています。」（設計 §4.3）
  if (!draft || draft.completed) redirect("/purchases/drafts?completed=1");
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
