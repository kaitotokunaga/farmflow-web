// 責務: 仕入の新規（区分は一覧の区分）。?draft= なら下書きの中身を入れて仕上げる。値を読み、画面は機能の部品に任せる
import { notFound, redirect } from "next/navigation";

import { todayJst } from "@/core/date-only";
import { Id } from "@/core/id";
import {
  draftOpenState,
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
  const categoryId = Id.safeParse((await params).categoryId).data;
  if (!categoryId) notFound();
  const { draft: draftId } = await searchParams;
  const categories = await listPurchaseCategories();
  // 下書きは区分を確かめる前に読む（区分が停止されていれば一覧へ戻して知らせる）
  let d = null;
  if (draftId !== undefined) {
    const parsed = Id.safeParse(draftId);
    if (!parsed.success) notFound();
    d = await getPurchaseDraft(parsed.data);
    // 仕上げ済み・削除済み（設計 §4.3）、区分の停止（F-030 の広げ）は一覧へ戻して文言を出す
    const state = draftOpenState(d, categories);
    if (!d || state !== "open") redirect(`/purchases/drafts?${state}=1`);
    if (d.categoryId !== categoryId) notFound();
  }
  // 一覧と同じく、入口に出る区分（停止・調整項目でない）だけ
  if (!categories.some((c) => c.id === categoryId)) notFound();
  const data = await getPurchaseForm(categoryId, null);
  if (!data) notFound();
  // 仕上げは今選べる値だけ（F-030 仮決定 B）
  const draft = d ? dropUnselectable(d, data) : null;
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
