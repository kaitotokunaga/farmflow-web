// 責務: 収穫の新規。値を読み、画面は機能の部品に任せる
import { notFound } from "next/navigation";

import { todayJst } from "@/core/date-only";
import { getHarvestForm, HarvestForm } from "@/features/purchases";
import { requireUser } from "@/platform/auth/require-user";

import { deleteHarvestAction, saveHarvestAction } from "../actions";

export default async function NewHarvestPage() {
  await requireUser();
  const data = await getHarvestForm(null);
  if (!data) notFound();
  return <HarvestForm data={data} today={todayJst(new Date())} save={saveHarvestAction} remove={deleteHarvestAction} />;
}
