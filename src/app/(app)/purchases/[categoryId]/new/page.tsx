// 責務: 仕入の新規（区分は一覧の区分）。値を読み、画面は機能の部品に任せる
import { notFound } from "next/navigation";

import { todayJst } from "@/core/date-only";
import { getPurchaseForm, listPurchaseCategories, PurchaseForm } from "@/features/purchases";
import { requireUser } from "@/platform/auth/require-user";

import { confirmInvoiceAction, deletePurchaseAction, savePurchaseAction } from "../actions";

export default async function NewPurchasePage({ params }: PageProps<"/purchases/[categoryId]/new">) {
  await requireUser();
  const { categoryId } = await params;
  // 一覧と同じく、入口に出る区分（停止・調整項目でない）だけ
  if (!(await listPurchaseCategories()).some((c) => c.id === categoryId)) notFound();
  const data = await getPurchaseForm(categoryId, null);
  if (!data) notFound();
  return (
    <PurchaseForm
      data={data}
      today={todayJst(new Date())}
      save={savePurchaseAction}
      remove={deletePurchaseAction}
      confirmInvoice={confirmInvoiceAction}
    />
  );
}
