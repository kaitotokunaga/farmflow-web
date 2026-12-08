// 責務: クイック仕入（スマホの［＋仕入］）。区分は URL の ?category= で選び、選択肢を読み直す
import { z } from "zod";

import { todayJst } from "@/core/date-only";
import { getQuickPurchaseData, QuickPurchaseForm } from "@/features/purchases";
import { requireUser } from "@/platform/auth/require-user";

import { savePurchaseAction } from "../[categoryId]/actions";
import { savePurchaseDraftAction } from "../drafts/actions";

export default async function QuickPurchasePage({ searchParams }: PageProps<"/purchases/quick">) {
  await requireUser();
  const { category } = await searchParams;
  const parsed = z.guid().safeParse(category);
  const data = await getQuickPurchaseData(parsed.success ? parsed.data : null);
  // 入口に出ない区分（停止など）は選んでいないのと同じ
  const categoryId = parsed.success && data.categories.some((c) => c.id === parsed.data) ? parsed.data : null;
  return (
    <QuickPurchaseForm
      data={categoryId ? data : { ...data, form: null }}
      initial={{
        id: null,
        categoryId,
        purchaseDate: todayJst(new Date()),
        partnerId: null,
        itemId: null,
        specId: null,
        grossQuantity: "",
        quantity: "",
        unitPrice: "",
        memo: "",
        auxiliaries: {},
      }}
      notices={[]}
      saveDraft={savePurchaseDraftAction}
      savePurchase={savePurchaseAction}
    />
  );
}
