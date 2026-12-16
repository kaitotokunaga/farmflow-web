// 責務: 請求／支払の結合テストの種（仕入・調整項目の区分・相殺の当事者）と、保存の入力の組み立て
import { eq } from "drizzle-orm";

import type { DateOnly } from "@/core/primitives";
import { savePurchase } from "@/features/purchases";
import { saveSales } from "@/features/sales";
import { cashEntrySeen, getCashEntryDetail, saveSettlementUnit, SaveSettlementUnitInput } from "@/features/settlements";
import type { Db } from "@/platform/db/client";
import { carryovers, cashAllocations, cashEntries, offsetGenerations, offsets, salesLines } from "@/platform/db/schema";

import { insertSale, lineForm, purchaseForm, seedCategory, seedPartner, USER } from "./purchase-fixtures";
import { salesForm, salesLine, seedPurchaseLine } from "./sales-fixtures";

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

/** 入金／出金 1 行と、unitId があれば充当 1 行（額 allocated、充当日の既定は入金日）を直接入れる。状態の列は書かない */
export async function seedCash(
  db: Db,
  o: {
    side: "receivable" | "payable";
    partnerId: string;
    amount: number;
    entryDate: DateOnly;
    unitId?: string;
    allocated?: number;
    allocationDate?: DateOnly;
  },
): Promise<{ entryId: string; allocationId: string | null }> {
  const [e] = await db
    .insert(cashEntries)
    .values({ side: o.side, partnerId: o.partnerId, entryDate: o.entryDate, amount: o.amount })
    .returning({ id: cashEntries.id });
  if (o.unitId === undefined) return { entryId: e.id, allocationId: null };
  const [a] = await db
    .insert(cashAllocations)
    .values({
      side: o.side,
      cashEntryId: e.id,
      settlementUnitId: o.unitId,
      amount: o.allocated ?? o.amount,
      allocationDate: o.allocationDate ?? o.entryDate,
    })
    .returning({ id: cashAllocations.id });
  return { entryId: e.id, allocationId: a.id };
}

/**
 * 得意先 1 つと、請求を作る関数（内税の販売 1 件。対象額 = 数量 × 100 円）。端数処理は種まきのもの（行を足さないので、コミットする種にも使える）。
 * 販売は請求ごとの仕入の明細から引き当て、edit で数量を変えて保存し直す（伝票からの締め直し）
 */
export async function seedInvoices(db: Db, year: string) {
  const c = await seedCategory(db, { pricingMode: "weight_settlement", splitInventoryBySupplier: true });
  const customerId = await seedPartner(db, { isSupplier: false, isCustomer: true });
  const supplierId = await seedPartner(db);
  const salesDate = `${year}-01-20`;
  const invoice = async (quantity: string) => {
    const p = await seedPurchaseLine(db, c, { partnerId: supplierId, gross: "100000", date: `${year}-01-10` });
    const line = (q: string) =>
      salesLine({
        categoryId: c.categoryId,
        specId: c.specId,
        quantity: q,
        unitPriceTaxMode: "inclusive",
        allocations: [{ purchaseLineId: p.purchaseLineId, quantity: q }],
      });
    const sale = await saveSales(USER, salesForm({ customerId, salesDate, lines: [line(quantity)] }), db);
    const u = await saveSettlementUnit(
      USER,
      settlementForm({ side: "receivable", partnerId: customerId, documentIds: [sale.id], issueDate: `${year}-01-31` }),
      db,
    );
    const edit = (q: string, on: Db = db) =>
      saveSales(USER, salesForm({ customerId, id: sale.id, version: 1, salesDate, lines: [line(q)] }), on);
    return { unitId: u.id, edit };
  };
  return { ...c, customerId, supplierId, invoice };
}

/** 相殺 1 本と世代 1（額 amount）を直接入れて id を返す。請求／支払の列は書かない */
export async function seedOffset(
  db: Db,
  o: {
    partnerId: string;
    receivableUnitId: string;
    payableUnitId: string;
    amount: number;
    offsetDate: DateOnly;
    memo?: string | null;
  },
): Promise<string> {
  const { amount, memo, ...offset } = o;
  const [row] = await db.insert(offsets).values(offset).returning({ id: offsets.id });
  await db
    .insert(offsetGenerations)
    .values({ offsetId: row.id, generation: 1, amount, offsetDate: o.offsetDate, memo: memo ?? null });
  return row.id;
}

/** 繰越 1 本を直接入れて id を返す。請求／支払の列は書かない */
export async function seedCarryover(
  db: Db,
  c: {
    partnerId: string;
    side: "receivable" | "payable";
    fromUnitId: string;
    toUnitId: string;
    amount: number;
    carryoverDate: DateOnly;
  },
): Promise<string> {
  const [row] = await db.insert(carryovers).values(c).returning({ id: carryovers.id });
  return row.id;
}

/** 取消・修正の入力の seen*（画面が今その入金を開いたときに見るもの） */
export async function seenOf(db: Db, entryId: string) {
  const detail = await getCashEntryDetail(entryId, db);
  return detail ? cashEntrySeen(detail) : { seenUnitIds: [], seenRefundIds: [] };
}

/**
 * 同じ取引先（得意先かつ仕入先）の請求と支払を作る関数（内税。清算額 = 数量 × 100 円。発行日の既定は year-01-31）。
 * 支払の quantity が "" なら清算重量が未確定の仕入。partnerId を渡すと別の取引先の支払
 */
export async function seedOffsetParties(db: Db, year = "2098") {
  const c = await seedCategory(db);
  const weight = await seedCategory(db, { pricingMode: "weight_settlement" });
  const partnerId = await seedPartner(db, { isCustomer: true });
  const defaultIssueDate = `${year}-01-31`;
  const receivable = async (quantity: string, opts: { issueDate?: DateOnly } = {}) => {
    const [lineId] = await insertSale(
      db,
      {
        documentNumber: `S-${year}01-${crypto.randomUUID().slice(0, 8)}`,
        salesDate: `${year}-01-05`,
        customerId: partnerId,
      },
      [{ specId: c.specId, sourcePartnerId: null, quantity, unitPriceTaxMode: "inclusive" }],
    );
    const [sale] = await db
      .select({ documentId: salesLines.documentId })
      .from(salesLines)
      .where(eq(salesLines.id, lineId));
    const issueDate = opts.issueDate ?? defaultIssueDate;
    const form = settlementForm({ side: "receivable", partnerId, documentIds: [sale.documentId], issueDate });
    return (await saveSettlementUnit(USER, form, db)).id;
  };
  const payable = async (quantity: string, partner = partnerId, opts: { issueDate?: DateOnly } = {}) => {
    const p = await savePurchase(
      USER,
      purchaseForm({
        categoryId: quantity === "" ? weight.categoryId : c.categoryId,
        partnerId: partner,
        purchaseDate: `${year}-01-10`,
        lines: [
          quantity === ""
            ? lineForm({ specId: weight.specId, pricingMode: "weight_settlement", quantity: "", grossQuantity: "40" })
            : lineForm({ specId: c.specId, quantity, unitPrice: "100", unitPriceTaxMode: "inclusive" }),
        ],
      }),
      db,
    );
    const issueDate = opts.issueDate ?? defaultIssueDate;
    const form = settlementForm({ side: "payable", partnerId: partner, documentIds: [p.id], issueDate });
    return (await saveSettlementUnit(USER, form, db)).id;
  };
  return { partnerId, receivable, payable, categories: [c, weight] };
}
