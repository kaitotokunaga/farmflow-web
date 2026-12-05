// 責務: 設定 › 組織情報（一覧なし。1 枚のフォーム・作業中の確認）
import { CompanyForm, EditPresence, getCompanyProfile } from "@/features/masters";
import { requireUser } from "@/platform/auth/require-user";

import { leavePresenceAction, touchPresenceAction } from "@/app/(app)/presence-actions";
import { updateCompanyProfileAction } from "./actions";

export default async function CompanyPage() {
  await requireUser();
  const profile = await getCompanyProfile();
  return (
    <>
      <CompanyForm key={profile.version} profile={profile} update={updateCompanyProfileAction} />
      {profile.id !== null && (
        <EditPresence
          target={{ targetType: "company", targetId: profile.id }}
          touch={touchPresenceAction}
          leave={leavePresenceAction}
          backHref="/settings/company"
        />
      )}
    </>
  );
}
