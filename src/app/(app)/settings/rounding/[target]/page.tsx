// 責務: 設定 › 端数処理の詳細（支払／請求の世代の追加・編集・作業中の確認）
import { notFound } from "next/navigation";

import { leavePresenceAction, touchPresenceAction } from "@/app/(app)/presence-actions";
import { todayJst } from "@/core/date-only";
import {
  EditPresence,
  getRoundingTarget,
  ROUNDING_PRESENCE_ID,
  ROUNDING_TARGETS,
  RoundingDetail,
} from "@/features/masters";
import { requireUser } from "@/platform/auth/require-user";

import { addRoundingRuleAction, updateRoundingRuleAction } from "../actions";

export default async function RoundingTargetPage({ params }: PageProps<"/settings/rounding/[target]">) {
  await requireUser();
  const { target } = await params;
  const known = ROUNDING_TARGETS.find((t) => t === target);
  if (!known) notFound();
  const today = todayJst(new Date());
  const detail = await getRoundingTarget(known, today);
  return (
    <>
      <RoundingDetail detail={detail} today={today} add={addRoundingRuleAction} update={updateRoundingRuleAction} />
      <EditPresence
        target={{ targetType: "rounding", targetId: ROUNDING_PRESENCE_ID[known] }}
        touch={touchPresenceAction}
        leave={leavePresenceAction}
        backHref="/settings/rounding"
      />
    </>
  );
}
