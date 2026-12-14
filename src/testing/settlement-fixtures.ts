// 責務: 請求／支払の結合テストの種（仕入・調整項目の区分）と、保存の入力の組み立て
import { savePurchase } from "@/features/purchases";
import { SaveSettlementUnitInput } from "@/features/settlements";
import type { Db } from "@/platform/db/client";

import { lineForm, purchaseForm, seedCategory, USER } from "./purchase-fixtures";

/** 種まきの税率区分（標準 10%） */
export const STANDARD = "12121212-1212-1212-1212-121212121203";

type AdjustmentForm = {
  id?: string | null;
  specId: string | null;
  quantity: string;
  unitPrice: string;
  unitPriceTaxMode?: "exclusive" | "inclusive";
  taxCategoryId?: string | null;
};

export const settlementForm = (o: {
  side: "receivable" | "payable";
  partnerId: string;
  documentIds?: string[];
  issueDate?: string;
  transferDueDate?: string;
  name?: string;
  memo?: string;
  internalMemo?: string;
  sealChoice?: "round" | "square" | "none";
  adjustments?: AdjustmentForm[];
  renumberConfirmed?: boolean;
  id?: string | null;
  version?: number | null;
}): SaveSettlementUnitInput =>
  SaveSettlementUnitInput.parse({
    id: null,
    version: null,
    name: "テスト",
    issueDate: "2093-01-31",
    transferDueDate: o.side === "receivable" ? (o.issueDate ?? "2093-01-31") : "",
    sealChoice: "round",
    memo: "",
    internalMemo: "",
    documentIds: [],
    renumberConfirmed: false,
    ...o,
    adjustments: (o.adjustments ?? []).map((a) => ({ unitPriceTaxMode: "exclusive", taxCategoryId: STANDARD, ...a })),
  });

/** 仕入 1 件（標準の明細 1 つ・外税）。数量 × 単価が明細金額 */
export async function seedPurchase(
  db: Db,
  c: { categoryId: string; specId: string },
  o: { partnerId: string; quantity?: string; unitPrice?: string; taxCategoryId?: string; date?: string },
) {
  return savePurchase(
    USER,
    purchaseForm({
      categoryId: c.categoryId,
      partnerId: o.partnerId,
      purchaseDate: o.date ?? "2093-01-10",
      lines: [
        lineForm({
          specId: c.specId,
          quantity: o.quantity ?? "10",
          unitPrice: o.unitPrice ?? "100",
          taxCategoryId: o.taxCategoryId ?? STANDARD,
        }),
      ],
    }),
    db,
  );
}

/** 「調整項目として利用する」区分（ほかのオプションは OFF）と、品目 1 つ・裏の規格 1 つ */
export const seedAdjustmentCategory = (db: Db) =>
  seedCategory(db, { allowsSettlementAdjustment: true, tracksInventory: false });
