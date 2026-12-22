// 責務: 受注ボード（不足の表と受注の一覧）。読み出して、表示は機能の部品に任せる
import {
  getOrderBoard,
  listOpenOrders,
  ORDER_BUNDLE_CUSTOMER_STOPPED_MESSAGE,
  ORDER_CATEGORY_SUSPENDED_MESSAGE,
  ORDER_COMPLETED_MESSAGE,
  OrderBoard,
} from "@/features/sales";
import { requireUser } from "@/platform/auth/require-user";

export default async function OrdersPage({ searchParams }: PageProps<"/orders">) {
  const { userId, email } = await requireUser();
  const { completed, suspended, stopped } = await searchParams;
  const [board, orders] = await Promise.all([getOrderBoard(), listOpenOrders()]);
  return (
    <OrderBoard
      board={board}
      // shortcut: 利用者の名前を持つ表が無いので、自分はメールアドレス・他の人は「ほかの利用者」（仕入の下書きと同じ）。名前の置き場ができたら引く
      orders={orders.map((o) => ({ ...o, createdByName: o.createdBy === userId ? email : "ほかの利用者" }))}
      notice={
        completed === "1"
          ? ORDER_COMPLETED_MESSAGE
          : suspended === "1"
            ? ORDER_CATEGORY_SUSPENDED_MESSAGE
            : stopped === "1"
              ? ORDER_BUNDLE_CUSTOMER_STOPPED_MESSAGE
              : undefined
      }
    />
  );
}
