// 責務: 設定 › 端数処理の枠。左に支払・請求の 2 行（検索・並べ替え・新規なし。WinUI 版と同じ）、右に詳細
import { todayJst } from "@/core/date-only";
import { listRoundingTargets, MasterList, MasterSplit } from "@/features/masters";
import { requireUser } from "@/platform/auth/require-user";

export default async function RoundingLayout({ children }: LayoutProps<"/settings/rounding">) {
  await requireUser();
  const targets = await listRoundingTargets(todayJst(new Date()));
  return (
    <MasterSplit
      list={
        <MasterList
          items={targets.map((t) => ({ id: t.target, name: t.label, isSuspended: false, subtitle: t.subtitle }))}
          basePath="/settings/rounding"
          searchable={false}
        />
      }
    >
      {children}
    </MasterSplit>
  );
}
