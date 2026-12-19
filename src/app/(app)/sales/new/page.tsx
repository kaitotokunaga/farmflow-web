// 責務: 販売の新規。?order= なら受注の中身を入れて販売にする。値を読み、画面は機能の部品に任せる
import { notFound, redirect } from "next/navigation";

import { todayJst } from "@/core/date-only";
import { Id } from "@/core/id";
import { getSalesForm, getSalesOrder, orderOpenState, orderPrefill, SalesForm } from "@/features/sales";
import { requireUser } from "@/platform/auth/require-user";

import { deleteSalesAction, listAllocationCandidatesAction, saveSalesAction, setShippingAction } from "../actions";

export default async function NewSalesPage({ searchParams }: PageProps<"/sales/new">) {
  await requireUser();
  const { order: orderParam } = await searchParams;
  const orderId = orderParam === undefined ? null : Id.safeParse(orderParam);
  if (orderId && !orderId.success) notFound();
  const data = await getSalesForm(null);
  if (!data) notFound();
  const today = todayJst(new Date());
  let prefill = null;
  if (orderId) {
    const order = await getSalesOrder(orderId.data);
    // 済み・削除済み、区分の停止は受注ボードへ戻して文言を出す（仕入の下書きと同じ。設計 §4.4）
    const state = orderOpenState(order, data.categories);
    if (!order || state !== "open") redirect(`/orders?${state}=1`);
    // 今選べる値だけ入れる（ADR 017）。単価は販売日（今日）の単価表
    prefill = orderPrefill(order, data, today);
  }
  return (
    <SalesForm
      data={data}
      today={today}
      save={saveSalesAction}
      remove={deleteSalesAction}
      setShipping={setShippingAction}
      listCandidates={listAllocationCandidatesAction}
      prefill={prefill}
      notices={prefill?.messages}
    />
  );
}
