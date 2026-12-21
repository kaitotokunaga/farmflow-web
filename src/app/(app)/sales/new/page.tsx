// 責務: 販売の新規。?order= なら受注の中身を入れて販売にする（同じ得意先の受注は何件か並べてまとめられる）。値を読み、画面は機能の部品に任せる
import { notFound, redirect } from "next/navigation";

import { todayJst } from "@/core/date-only";
import { Id } from "@/core/id";
import {
  canBundle,
  getSalesForm,
  getSalesOrders,
  ORDER_BUNDLE_MAX,
  orderOpenState,
  orderPrefill,
  SalesForm,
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
    // どれかが済み・削除済み、区分の停止は受注ボードへ戻して文言を出す（仕入の下書きと同じ。設計 §4.4）。済みを先に見る
    const states = orders.map((o) => orderOpenState(o, data));
    if (states.includes("completed")) redirect("/orders?completed=1");
    if (states.includes("suspended")) redirect("/orders?suspended=1");
    const open = orders.filter((o) => o !== null);
    // 一覧は違う得意先をまとめさせないので、URL を手で作ったときだけ
    if (!canBundle(open)) notFound();
    // 今選べる値だけ入れる（ADR 017）。単価は販売日（今日）の単価表
    prefill = orderPrefill(open, data, today);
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
