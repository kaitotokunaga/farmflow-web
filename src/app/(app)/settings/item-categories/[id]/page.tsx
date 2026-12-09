// 責務: 設定 › 区分の詳細（旗・加算区分・付帯数量区分・停止／再開・作業中の確認）
import { notFound } from "next/navigation";

import { leavePresenceAction, touchPresenceAction } from "@/app/(app)/presence-actions";
import { Id } from "@/core/id";
import { EditPresence, getItemCategory, ItemCategoryDetail } from "@/features/masters";
import { requireUser } from "@/platform/auth/require-user";

import { setItemCategorySuspendedAction, updateItemCategoryAction } from "../actions";

export default async function ItemCategoryDetailPage({ params }: PageProps<"/settings/item-categories/[id]">) {
  await requireUser();
  const { id } = await params;
  if (!Id.safeParse(id).success) notFound();
  const detail = await getItemCategory(id);
  if (!detail) notFound();
  return (
    <>
      <ItemCategoryDetail
        key={`${detail.id}:${detail.version}`}
        detail={detail}
        update={updateItemCategoryAction}
        setSuspended={setItemCategorySuspendedAction}
      />
      <EditPresence
        target={{ targetType: "item_category", targetId: detail.id }}
        touch={touchPresenceAction}
        leave={leavePresenceAction}
        backHref="/settings/item-categories"
      />
    </>
  );
}
