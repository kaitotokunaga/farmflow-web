// 責務: 仕入の結合テストの種（区分・品目・規格・仕入先・付帯の種類）と、保存の入力の組み立て
import { eq } from "drizzle-orm";

import { SaveHarvestInput, SavePurchaseDraftInput, SavePurchaseInput } from "@/features/purchases";
import type { Db } from "@/platform/db/client";
import {
  auxiliaryQuantityTypes,
  itemCategories,
  items,
  partners,
  salesDocuments,
  salesLines,
  specs,
  units,
} from "@/platform/db/schema";

export const USER = "44444444-4444-4444-8444-444444444444";
/** 種まきの税率区分（軽減） */
export const REDUCED = "12121212-1212-1212-1212-121212121202";

const uniq = (p: string) => `${p}-${crypto.randomUUID().slice(0, 8)}`;

export async function seedUnit(db: Db, name = uniq("単位T")): Promise<string> {
  const [u] = await db.insert(units).values({ name }).returning({ id: units.id });
  return u.id;
}

/** 区分 1 つと、品目 1 つ・裏の規格 1 つ（規格を使わない区分） */
export async function seedCategory(db: Db, o: Partial<typeof itemCategories.$inferInsert> = {}) {
  const [c] = await db
    .insert(itemCategories)
    .values({ name: uniq("区分T"), defaultTaxCategoryId: REDUCED, tracksInventory: true, ...o })
    .returning({ id: itemCategories.id });
  const unitId = await seedUnit(db);
  const specId = await seedSpec(db, c.id, unitId);
  return { categoryId: c.id, unitId, specId };
}

export async function seedSpec(
  db: Db,
  categoryId: string,
  unitId: string,
  o: { itemSuspended?: boolean; specSuspended?: boolean } = {},
): Promise<string> {
  const [i] = await db
    .insert(items)
    .values({ categoryId, name: uniq("品目T"), unitId, isSuspended: o.itemSuspended ?? false })
    .returning({ id: items.id });
  const [s] = await db
    .insert(specs)
    .values({ itemId: i.id, name: "base", isBase: true, isSuspended: o.specSuspended ?? false })
    .returning({ id: specs.id });
  return s.id;
}

export async function seedPartner(db: Db, o: Partial<typeof partners.$inferInsert> = {}): Promise<string> {
  const [p] = await db
    .insert(partners)
    .values({ name: uniq("仕入先T"), isSupplier: true, ...o })
    .returning({ id: partners.id });
  return p.id;
}

export async function seedAuxiliaryType(db: Db, categoryId: string, name: string, unitName: string) {
  const unitId = await seedUnit(db, uniq(unitName));
  const [a] = await db
    .insert(auxiliaryQuantityTypes)
    .values({ itemCategoryId: categoryId, name, unitId })
    .returning({ id: auxiliaryQuantityTypes.id });
  return { id: a.id, unitId };
}

type LineForm = {
  id?: string | null;
  specId: string;
  pricingMode?: "standard" | "weight_settlement";
  requiresStrictInboundQuantity?: boolean;
  quantity?: string;
  grossQuantity?: string;
  inboundQuantity?: string;
  unitPrice?: string;
  unitPriceTaxMode?: "exclusive" | "inclusive";
  taxCategoryId?: string;
  auxiliaries?: { typeId: string; quantity: string }[];
};

export const lineForm = (o: LineForm) => ({
  id: null,
  pricingMode: "standard",
  requiresStrictInboundQuantity: false,
  quantity: "10",
  grossQuantity: "",
  inboundQuantity: "",
  unitPrice: "100",
  unitPriceTaxMode: "exclusive",
  taxCategoryId: REDUCED,
  memo: "",
  internalMemo: "",
  auxiliaries: [],
  ...o,
});

export const purchaseForm = (o: {
  categoryId: string;
  partnerId: string;
  lines: ReturnType<typeof lineForm>[];
  id?: string | null;
  version?: number | null;
  purchaseDate?: string;
  renumberConfirmed?: boolean;
  memo?: string;
  draftId?: string | null;
}): SavePurchaseInput =>
  SavePurchaseInput.parse({
    id: null,
    version: null,
    purchaseDate: "2090-01-15",
    deliveryDate: null,
    memo: "",
    internalMemo: "",
    renumberConfirmed: false,
    ...o,
  });

export const draftForm = (o: Partial<Record<keyof SavePurchaseDraftInput, unknown>> & { categoryId: string }) =>
  SavePurchaseDraftInput.parse({
    id: null,
    purchaseDate: null,
    partnerId: null,
    itemId: null,
    specId: null,
    grossQuantity: "",
    quantity: "",
    unitPrice: "",
    memo: null,
    auxiliaries: [],
    ...o,
  });

/** 規格を使う区分（付帯 ON）と、品目 1 つ・表の規格「L」 */
export async function seedSpecCategory(db: Db) {
  const c = await seedCategory(db, { usesSpecs: true, allowsAuxiliaryQuantity: true });
  const [{ itemId, itemName }] = await db
    .select({ itemId: items.id, itemName: items.name })
    .from(specs)
    .innerJoin(items, eq(items.id, specs.itemId))
    .where(eq(specs.id, c.specId));
  const [l] = await db.insert(specs).values({ itemId, name: "L" }).returning({ id: specs.id });
  return { categoryId: c.categoryId, unitId: c.unitId, itemId, itemName, specL: l.id, baseSpecId: c.specId };
}

/** 収穫の対象の区分（収穫 ON） */
export const seedHarvestCategory = (db: Db, o: Partial<typeof itemCategories.$inferInsert> = {}) =>
  seedCategory(db, { allowsOwnHarvest: true, ...o });

export const harvestLine = (o: {
  id?: string | null;
  specId: string;
  quantity?: string;
  unitPrice?: string;
  unitPriceTaxMode?: "exclusive" | "inclusive";
  memo?: string | null;
  auxiliaries?: { typeId: string; quantity: string }[];
}) => ({
  id: null,
  quantity: "10",
  unitPrice: "100",
  unitPriceTaxMode: "exclusive",
  memo: null,
  auxiliaries: [],
  ...o,
});

export const harvestForm = (o: {
  lines: ReturnType<typeof harvestLine>[];
  id?: string | null;
  version?: number | null;
  purchaseDate?: string;
  deliveryDate?: string | null;
  memo?: string | null;
}): SaveHarvestInput =>
  SaveHarvestInput.parse({ id: null, version: null, purchaseDate: "2092-01-15", deliveryDate: null, memo: null, ...o });

/** 販売 1 件（販売の画面が無いので直接足す）。明細の金額は数量 × 単価の切り捨て。明細 ID を明細番号順に返す */
export async function insertSale(
  db: Db,
  d: { documentNumber: string; salesDate: string; customerId: string; voided?: boolean },
  lines: { specId: string; sourcePartnerId: string | null; quantity: string; unitPrice?: string }[],
): Promise<string[]> {
  const [doc] = await db
    .insert(salesDocuments)
    .values({ ...d, roundingMethod: "floor", voidedAt: d.voided ? new Date() : null })
    .returning({ id: salesDocuments.id });
  const rows = await db
    .insert(salesLines)
    .values(
      lines.map((l, i) => ({
        documentId: doc.id,
        lineNo: i + 1,
        specId: l.specId,
        sourcePartnerId: l.sourcePartnerId,
        quantity: l.quantity,
        unitPrice: l.unitPrice ?? "100",
        unitPriceTaxMode: "exclusive" as const,
        taxCategoryId: REDUCED,
        lineAmount: Math.floor(Number(l.quantity) * Number(l.unitPrice ?? "100")),
      })),
    )
    .returning({ id: salesLines.id, lineNo: salesLines.lineNo });
  return rows.sort((a, b) => a.lineNo - b.lineNo).map((r) => r.id);
}
