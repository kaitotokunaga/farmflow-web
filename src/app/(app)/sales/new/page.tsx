// 責務: 販売の新規。?order= なら受注の中身を入れて販売にする（同じ得意先の受注は何件か並べてまとめられる）。値を読み、画面は機能の部品に任せる
import { notFound, redirect } from "next/navigation";

import { todayJst } from "@/core/date-only";
import { Id } from "@/core/id";
import {
  getSalesForm,
  getSalesOrders,
  ORDER_BUNDLE_MAX,
  orderPrefill,
  SalesForm,
  salesFromOrdersState,
} from "@/features/sales";
import { requireUser } from "@/platform/auth/require-user";

import { deleteSalesAction, listAllocationCandidatesAction, saveSalesAction, setShippingAction } from "../actions";

export default async function NewSalesPage({ searchParams }: PageProps<"/sales/new">) {
  await requireUser();
  const { order: orderParam } = await searchParams;
  // ?order= は 1 つでも複数でも受け、小文字にそろえて重複を除く（保存の入力と同じ）
  const orderIds = [...new Set([orderParam ?? []].flat().map((id) => id.toLowerCase()))];
  if (orderIds.length > ORDER_BUNDLE_MAX || orderIds.some((id) => !Id.safeParse(id).success)) notFound();
  const data = await getSalesForm(null);
  if (!data) notFound();
  const today = todayJst(new Date());
  let prefill = null;
  if (orderIds.length > 0) {
    const orders = await getSalesOrders(orderIds);
    // 済み・削除済み、区分の停止、まとめる受注の得意先の停止は受注ボードへ戻して文言を出す（仕入の下書きと同じ。設計 §4.4）
    const state = salesFromOrdersState(orders, data);
    if (state === "completed") redirect("/orders?completed=1");
    if (state === "suspended") redirect("/orders?suspended=1");
    if (state === "customer_stopped") redirect("/orders?stopped=1");
    if (state === "not_found") notFound();
    // 今選べる値だけ入れる（ADR 017）。単価は販売日（今日）の単価表
    prefill = orderPrefill(
      orders.filter((o) => o !== null),
      data,
      today,
    );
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
