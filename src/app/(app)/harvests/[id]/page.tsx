// 責務: 収穫の詳細（編集・読むだけ・削除）と作業中の確認。値を読み、画面は機能の部品に任せる
import { notFound } from "next/navigation";

import { leavePresenceAction, touchPresenceAction } from "@/app/(app)/presence-actions";
import { todayJst } from "@/core/date-only";
import { Id } from "@/core/id";
import { EditPresence } from "@/features/masters";
import { getHarvestForm, HarvestForm, parseHarvestFilter, toHarvestQuery } from "@/features/purchases";
import { requireUser } from "@/platform/auth/require-user";

import { deleteHarvestAction, fixLineAction, saveHarvestAction, unfixLineAction } from "../actions";

export default async function HarvestDetailPage({ params, searchParams }: PageProps<"/harvests/[id]">) {
  await requireUser();
  const [{ id }, query] = await Promise.all([params, searchParams]);
  if (!Id.safeParse(id).success) notFound();
  const data = await getHarvestForm(id);
  if (!data?.document) notFound();
  // 一覧の条件は生のまま使わず、検証して作り直す
  const today = todayJst(new Date());
  const list = typeof query.list === "string" ? query.list : "";
  const listQuery = toHarvestQuery(parseHarvestFilter(Object.fromEntries(new URLSearchParams(list)), today), today);
  return (
    <>
      <HarvestForm
        key={`${id}:${data.document.version}`}
        data={data}
        today={today}
        save={saveHarvestAction}
        remove={deleteHarvestAction}
        fix={fixLineAction}
        unfix={unfixLineAction}
        listQuery={listQuery}
      />
      {/* 収穫は仕入と同じ表なので、作業中の確認も仕入の種類で持つ */}
      <EditPresence
        target={{ targetType: "purchase", targetId: id }}
        touch={touchPresenceAction}
        leave={leavePresenceAction}
        backHref={`/harvests${listQuery ? `?${listQuery}` : ""}`}
      />
    </>
  );
}
