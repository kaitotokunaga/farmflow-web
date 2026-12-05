// 責務: 設定 › 取引先の枠。左に一覧＋新規、右に詳細（子のページ）
import { listPartners, MasterList, MasterSplit, PartnerCreateDialog, partnerRoles } from "@/features/masters";
import { requireUser } from "@/platform/auth/require-user";

import { createPartnerAction } from "./actions";

export default async function PartnersLayout({ children }: LayoutProps<"/settings/partners">) {
  await requireUser();
  const partners = await listPartners();
  return (
    <MasterSplit
      list={
        <MasterList
          items={partners.map((p) => ({ ...p, subtitle: partnerRoles(p) }))}
          basePath="/settings/partners"
          createButton={<PartnerCreateDialog create={createPartnerAction} />}
        />
      }
    >
      {children}
    </MasterSplit>
  );
}
