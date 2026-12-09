// 責務: 設定 › 単位の詳細（その場で編集・停止／再開・作業中の確認）
import { notFound } from "next/navigation";

import { Id } from "@/core/id";
import { EditPresence, getUnit, UnitDetailForm } from "@/features/masters";
import { requireUser } from "@/platform/auth/require-user";

import { leavePresenceAction, touchPresenceAction } from "@/app/(app)/presence-actions";
import { setUnitSuspendedAction, updateUnitAction } from "../actions";

export default async function UnitDetailPage({ params }: PageProps<"/settings/units/[id]">) {
  await requireUser();
  const { id } = await params;
  if (!Id.safeParse(id).success) notFound();
  const unit = await getUnit(id);
  if (!unit) notFound();
  return (
    <>
      <UnitDetailForm
        key={`${unit.id}:${unit.version}`}
        unit={unit}
        update={updateUnitAction}
        setSuspended={setUnitSuspendedAction}
      />
      <EditPresence
        target={{ targetType: "unit", targetId: unit.id }}
        touch={touchPresenceAction}
        leave={leavePresenceAction}
        backHref="/settings/units"
      />
    </>
  );
}
