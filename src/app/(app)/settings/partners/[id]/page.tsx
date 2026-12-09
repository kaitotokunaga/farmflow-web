// 責務: 設定 › 取引先の詳細（その場で編集・停止／再開・作業中の確認）
import { notFound } from "next/navigation";

import { Id } from "@/core/id";
import { EditPresence, getPartner, PartnerDetail } from "@/features/masters";
import { requireUser } from "@/platform/auth/require-user";

import { leavePresenceAction, touchPresenceAction } from "@/app/(app)/presence-actions";
import { setPartnerSuspendedAction, updatePartnerAction } from "../actions";

export default async function PartnerDetailPage({ params }: PageProps<"/settings/partners/[id]">) {
  await requireUser();
  const { id } = await params;
  if (!Id.safeParse(id).success) notFound();
  const partner = await getPartner(id);
  if (!partner) notFound();
  return (
    <>
      <PartnerDetail
        key={`${partner.id}:${partner.version}`}
        partner={partner}
        update={updatePartnerAction}
        setSuspended={setPartnerSuspendedAction}
      />
      <EditPresence
        target={{ targetType: "partner", targetId: partner.id }}
        touch={touchPresenceAction}
        leave={leavePresenceAction}
        backHref="/settings/partners"
      />
    </>
  );
}
