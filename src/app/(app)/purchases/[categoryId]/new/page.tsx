// 責務: 仕入の新規（区分は一覧の区分）。?draft= なら下書きの中身を入れて仕上げる。値を読み、画面は機能の部品に任せる
import { notFound, redirect } from "next/navigation";
import { z } from "zod";

import { todayJst } from "@/core/date-only";
import {
  dropUnselectable,
  getPurchaseDraft,
  getPurchaseForm,
  listPurchaseCategories,
  PurchaseForm,
} from "@/features/purchases";
import { requireUser } from "@/platform/auth/require-user";

import { confirmInvoiceAction, deletePurchaseAction, savePurchaseAction } from "../actions";

export default async function NewPurchasePage({ params, searchParams }: PageProps<"/purchases/[categoryId]/new">) {
  await requireUser();
  const { categoryId } = await params;
  const { draft: draftId } = await searchParams;
  // 一覧と同じく、入口に出る区分（停止・調整項目でない）だけ
  if (!(await listPurchaseCategories()).some((c) => c.id === categoryId)) notFound();
  const data = await getPurchaseForm(categoryId, null);
  if (!data) notFound();

  let draft = null;
  if (draftId !== undefined) {
    const parsed = z.guid().safeParse(draftId);
    if (!parsed.success) notFound();
    const d = await getPurchaseDraft(parsed.data);
    // 仕上げ済み・削除済みは一覧へ戻して「この下書きはもう仕上げられています。」（設計 §4.3）
    if (!d || d.completed) redirect("/purchases/drafts?completed=1");
    if (d.categoryId !== categoryId) notFound();
    // 仕上げは今選べる値だけ（F-030 仮決定 B）
    draft = dropUnselectable(d, data);
  }
  return (
    <PurchaseForm
      data={data}
      today={todayJst(new Date())}
      save={savePurchaseAction}
      remove={deletePurchaseAction}
      confirmInvoice={confirmInvoiceAction}
      draft={draft}
      notices={draft?.messages}
    />
  );
}
