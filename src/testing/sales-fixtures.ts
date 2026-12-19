// 責務: 販売の結合テストの種（重量清算の区分・得意先・仕入）と、保存の入力の組み立て
import { eq } from "drizzle-orm";

import { savePurchase } from "@/features/purchases";
import { SaveSalesInput } from "@/features/sales";
import type { Db } from "@/platform/db/client";
import { purchaseLines, roundingRules } from "@/platform/db/schema";

import { lineForm, purchaseForm, REDUCED, seedCategory, seedPartner, USER } from "./purchase-fixtures";

export const SALES_DATE = "2090-01-20";

/** 重量清算（在庫・仕入先で分ける）の区分と、得意先・売掛の端数処理（切り上げ） */
export async function setupSales(db: Db, category: Parameters<typeof seedCategory>[1] = {}) {
  const c = await seedCategory(db, { pricingMode: "weight_settlement", splitInventoryBySupplier: true, ...category });
  const customerId = await seedPartner(db, { isSupplier: false, isCustomer: true });
  await db.insert(roundingRules).values({ target: "receivable", method: "ceiling", effectiveFrom: "2090-01-01" });
  return { ...c, customerId };
}

/** 仕入 1 件（明細 1 つ・総重量 gross）。仕入の明細 ID を返す */
export async function seedPurchaseLine(
  db: Db,
  c: { categoryId: string; specId: string },
  o: { partnerId?: string; gross: string; date?: string },
) {
  const partnerId = o.partnerId ?? (await seedPartner(db));
  const r = await savePurchase(
    USER,
    purchaseForm({
      categoryId: c.categoryId,
      partnerId,
      purchaseDate: o.date ?? "2090-01-10",
      lines: [lineForm({ specId: c.specId, pricingMode: "weight_settlement", quantity: "", grossQuantity: o.gross })],
    }),
    db,
  );
  const [l] = await db.select({ id: purchaseLines.id }).from(purchaseLines).where(eq(purchaseLines.documentId, r.id));
  return { purchaseLineId: l.id, purchaseDocumentId: r.id, partnerId, documentNumber: r.documentNumber };
}

type SalesLine = {
  id?: string | null;
  categoryId: string;
  specId: string;
  quantity?: string;
  unitPrice?: string;
  unitPriceTaxMode?: "exclusive" | "inclusive";
  surchargeTypeId?: string | null;
  surchargeUnitPrice?: string;
  sourcePartnerId?: string | null;
  allocate?: boolean;
  allocations?: { purchaseLineId: string; quantity: string }[];
};

export const salesLine = (o: SalesLine) => ({
  id: null,
  quantity: "500",
  unitPrice: "100",
  unitPriceTaxMode: "exclusive",
  taxCategoryId: REDUCED,
  surchargeTypeId: null,
  surchargeUnitPrice: "",
  sourcePartnerId: null,
  memo: "",
  internalMemo: "",
  auxiliaries: [],
  allocate: true,
  allocations: [],
  ...o,
});

export const salesForm = (o: {
  customerId: string;
  lines: ReturnType<typeof salesLine>[];
  id?: string | null;
  version?: number | null;
  salesDate?: string;
  renumberConfirmed?: boolean;
  shortageConfirmed?: boolean;
  orderId?: string | null;
}): SaveSalesInput =>
  SaveSalesInput.parse({
    id: null,
    version: null,
    salesDate: SALES_DATE,
    memo: "",
    internalMemo: "",
    renumberConfirmed: false,
    shortageConfirmed: true,
    orderId: null,
    ...o,
  });
