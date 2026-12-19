// 責務: 受注の直し。済み・削除済みは受注ボードへ戻して文言を出す（販売にするときと同じ）
import { notFound, redirect } from "next/navigation";

import { Id } from "@/core/id";
import { getOrderFormOptions, getSalesOrder, OrderForm } from "@/features/sales";
import { requireUser } from "@/platform/auth/require-user";

import { deleteOrderAction, saveOrderAction } from "../actions";

export default async function EditOrderPage({ params }: PageProps<"/orders/[id]">) {
  await requireUser();
  const { id } = await params;
  if (!Id.safeParse(id).success) notFound();
  const [order, options] = await Promise.all([getSalesOrder(id), getOrderFormOptions()]);
  if (!order || order.completedSalesDocumentId !== null) redirect("/orders?completed=1");
  return <OrderForm options={options} initial={order} save={saveOrderAction} remove={deleteOrderAction} />;
}
