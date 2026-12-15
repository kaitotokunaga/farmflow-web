// 責務: 仕入先ごとの流れ。URL の条件を検証して読み、表示は機能の部品に任せる
import { todayJst } from "@/core/date-only";
import { listFlowChoices, parseFlowFilter, readSupplierFlow, SupplierFlowView } from "@/features/purchases";
import { statusResetWarningCopy } from "@/features/settlements";
import { requireUser } from "@/platform/auth/require-user";

import { fixLineAction, settlePurchaseLineAction, splitPurchaseLineAction, unfixLineAction } from "./actions";

export default async function SupplierFlowPage({ searchParams }: PageProps<"/purchases/flow">) {
  await requireUser();
  const [query, choices] = await Promise.all([searchParams, listFlowChoices()]);
  const today = todayJst(new Date());
  const parsed = parseFlowFilter(query, today);
  // 選択肢に無い仕入先・品目（対象外の区分など）は選んでいないのと同じ
  const partnerId = choices.partners.some((p) => p.id === parsed.partnerId) ? parsed.partnerId : null;
  const itemId = choices.items.some((i) => i.id === parsed.itemId) ? parsed.itemId : null;
  const filter = { ...parsed, partnerId, itemId };
  const flow = partnerId && itemId ? await readSupplierFlow({ ...filter, partnerId, itemId }) : null;
  return (
    <SupplierFlowView
      today={today}
      filter={filter}
      choices={choices}
      flow={flow}
      settle={settlePurchaseLineAction}
      split={splitPurchaseLineAction}
      fix={fixLineAction}
      unfix={unfixLineAction}
      statusResetCopy={statusResetWarningCopy("payable")}
    />
  );
}
