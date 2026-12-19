// 責務: 受注の新規（ヘッダの［＋受注］）。選べる値を読み、画面は機能の部品に任せる
import { getOrderFormOptions, OrderForm } from "@/features/sales";
import { requireUser } from "@/platform/auth/require-user";

import { deleteOrderAction, saveOrderAction } from "../actions";

export default async function NewOrderPage() {
  await requireUser();
  return (
    <OrderForm
      options={await getOrderFormOptions()}
      initial={{ id: null, partnerId: "", categoryId: "", specId: "", quantity: "", dueDate: null, memo: "" }}
      save={saveOrderAction}
      remove={deleteOrderAction}
    />
  );
}
