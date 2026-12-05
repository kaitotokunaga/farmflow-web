// 責務: 設定 › 取引先の枠。左に一覧＋新規、右に詳細（子のページ）
import { listPartners, MasterList, MasterSplit, PartnerCreateDialog } from "@/features/masters";
import { requireUser } from "@/platform/auth/require-user";

import { createPartnerAction } from "./actions";

// WinUI 版 DisplayLabels.PartnerRoles
function roleLabel(p: { isSupplier: boolean; isCustomer: boolean }): string {
  return p.isSupplier && p.isCustomer ? "仕入先/得意先" : p.isSupplier ? "仕入先" : "得意先";
}

export default async function PartnersLayout({ children }: LayoutProps<"/settings/partners">) {
  await requireUser();
  const partners = await listPartners();
  return (
    <MasterSplit
      list={
        <MasterList
          items={partners.map((p) => ({ ...p, subtitle: roleLabel(p) }))}
          basePath="/settings/partners"
          createButton={<PartnerCreateDialog create={createPartnerAction} />}
        />
      }
    >
      {children}
    </MasterSplit>
  );
}
