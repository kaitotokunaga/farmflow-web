// 責務: 仕入の下書きの一覧。読み出して、表示は機能の部品に任せる
import {
  DRAFT_CATEGORY_SUSPENDED_MESSAGE,
  DRAFT_COMPLETED_MESSAGE,
  listPurchaseDrafts,
  PurchaseDraftList,
} from "@/features/purchases";
import { requireUser } from "@/platform/auth/require-user";

import { deletePurchaseDraftAction } from "./actions";

export default async function PurchaseDraftsPage({ searchParams }: PageProps<"/purchases/drafts">) {
  const { userId, email } = await requireUser();
  const { completed, suspended } = await searchParams;
  // shortcut: 利用者の名前を持つ表が無いので、自分はメールアドレス・他の人は「ほかの利用者」。名前の置き場ができたら引く
  const rows = (await listPurchaseDrafts()).map((r) => ({
    ...r,
    createdByName: r.createdBy === userId ? email : "ほかの利用者",
  }));
  return (
    <PurchaseDraftList
      rows={rows}
      notice={
        completed === "1" ? DRAFT_COMPLETED_MESSAGE : suspended === "1" ? DRAFT_CATEGORY_SUSPENDED_MESSAGE : undefined
      }
      remove={deletePurchaseDraftAction}
    />
  );
}
