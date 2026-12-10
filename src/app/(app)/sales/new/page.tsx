// 責務: 販売の新規。値を読み、画面は機能の部品に任せる
import { notFound } from "next/navigation";

import { todayJst } from "@/core/date-only";
import { getSalesForm, SalesForm } from "@/features/sales";
import { requireUser } from "@/platform/auth/require-user";

import { deleteSalesAction, listAllocationCandidatesAction, saveSalesAction, setShippingAction } from "../actions";

export default async function NewSalesPage() {
  await requireUser();
  const data = await getSalesForm(null);
  if (!data) notFound();
  return (
    <SalesForm
      data={data}
      today={todayJst(new Date())}
      save={saveSalesAction}
      remove={deleteSalesAction}
      setShipping={setShippingAction}
      listCandidates={listAllocationCandidatesAction}
    />
  );
}
