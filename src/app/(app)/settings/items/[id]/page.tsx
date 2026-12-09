// 責務: 設定 › 品目の詳細（区分・単位・閾値・単価／規格のカード・停止／再開・作業中の確認）
import { notFound } from "next/navigation";

import { leavePresenceAction, touchPresenceAction } from "@/app/(app)/presence-actions";
import { Id } from "@/core/id";
import { EditPresence, getItem, ItemDetail } from "@/features/masters";
import { requireUser } from "@/platform/auth/require-user";

import { reorderSpecsAction, setItemSuspendedAction, updateItemAction } from "../actions";

export default async function ItemDetailPage({ params }: PageProps<"/settings/items/[id]">) {
  await requireUser();
  const { id } = await params;
  if (!Id.safeParse(id).success) notFound();
  const detail = await getItem(id);
  if (!detail) notFound();
  return (
    <>
      <ItemDetail
        key={`${detail.id}:${detail.version}`}
        detail={detail}
        update={updateItemAction}
        setSuspended={setItemSuspendedAction}
        reorderSpecs={reorderSpecsAction}
      />
      <EditPresence
        target={{ targetType: "item", targetId: detail.id }}
        touch={touchPresenceAction}
        leave={leavePresenceAction}
        backHref="/settings/items"
      />
    </>
  );
}
