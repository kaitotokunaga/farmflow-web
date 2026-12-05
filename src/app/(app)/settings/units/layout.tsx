// 責務: 設定 › 単位の枠。左に一覧＋新規、右に詳細（子のページ）
import { listUnits, MasterList, MasterSplit, UnitCreateDialog } from "@/features/masters";
import { requireUser } from "@/platform/auth/require-user";

import { createUnitAction, reorderUnitsAction } from "./actions";

export default async function UnitsLayout({ children }: LayoutProps<"/settings/units">) {
  await requireUser();
  const units = await listUnits();
  return (
    <MasterSplit
      list={
        <MasterList
          items={units}
          basePath="/settings/units"
          createButton={<UnitCreateDialog create={createUnitAction} />}
          onReorder={reorderUnitsAction}
        />
      }
    >
      {children}
    </MasterSplit>
  );
}
