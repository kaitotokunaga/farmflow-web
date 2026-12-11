// 責務: 在庫の結合テストの種（区分・品目・規格と、仕入・収穫・販売・調整を表へ直接足す）。日付と登録日時を決めて並びを確かめるため、ユースケースを通さない
import type { Db } from "@/platform/db/client";
import {
  auxiliaryQuantityTypes,
  inventoryAdjustmentAuxiliaries,
  inventoryAdjustments,
  itemCategories,
  items,
  purchaseDocuments,
  purchaseLineAuxiliaries,
  purchaseLines,
  salesDocuments,
  salesLineAllocations,
  salesLineAuxiliaries,
  salesLines,
  specs,
} from "@/platform/db/schema";

import { REDUCED, seedUnit } from "./purchase-fixtures";

export const uniq = (p: string) => `${p}-${crypto.randomUUID().slice(0, 8)}`;
const at = (s: string) => new Date(s);

export async function invCategory(db: Db, o: Partial<typeof itemCategories.$inferInsert> = {}) {
  const [c] = await db
    .insert(itemCategories)
    .values({ name: uniq("区分I"), defaultTaxCategoryId: REDUCED, tracksInventory: true, ...o })
    .returning({ id: itemCategories.id, name: itemCategories.name });
  return c;
}

export async function invItem(db: Db, categoryId: string, o: Partial<typeof items.$inferInsert> = {}) {
  const unitId = await seedUnit(db, uniq("kg"));
  const [i] = await db
    .insert(items)
    .values({ categoryId, name: uniq("品目I"), unitId, ...o })
    .returning({ id: items.id, name: items.name });
  return i;
}

export async function invSpec(db: Db, itemId: string, o: Partial<typeof specs.$inferInsert> = {}) {
  const [s] = await db
    .insert(specs)
    .values({ itemId, name: "__BASE__", isBase: true, ...o })
    .returning({ id: specs.id });
  return s.id;
}

export async function invAuxType(db: Db, categoryId: string, name: string) {
  const unitId = await seedUnit(db, uniq("枚"));
  const [a] = await db
    .insert(auxiliaryQuantityTypes)
    .values({ itemCategoryId: categoryId, name, unitId })
    .returning({ id: auxiliaryQuantityTypes.id });
  return a.id;
}

type Aux = { typeId: string; name: string; unitName: string; quantity: string };

export async function invPurchase(
  db: Db,
  d: { kind?: "purchase" | "harvest"; partnerId: string; date: string; createdAt: string; number?: string },
  lines: { specId: string; quantity: string | null; gross?: string; fixed?: boolean; memo?: string; aux?: Aux[] }[],
) {
  const [doc] = await db
    .insert(purchaseDocuments)
    .values({
      kind: d.kind ?? "purchase",
      documentNumber: d.number ?? uniq("P"),
      purchaseDate: d.date,
      partnerId: d.partnerId,
      roundingMethod: "floor",
      createdAt: at(d.createdAt),
    })
    .returning({ id: purchaseDocuments.id, documentNumber: purchaseDocuments.documentNumber });
  const ids: string[] = [];
  for (const [i, l] of lines.entries()) {
    const [row] = await db
      .insert(purchaseLines)
      .values({
        documentId: doc.id,
        lineNo: i + 1,
        specId: l.specId,
        partnerId: d.partnerId,
        grossQuantity: l.gross ?? null,
        quantity: l.quantity,
        unitPrice: "100",
        unitPriceTaxMode: "exclusive",
        taxCategoryId: REDUCED,
        lineAmount: l.quantity === null ? null : 0,
        memo: l.memo ?? null,
        fixedAt: l.fixed ? new Date() : null,
      })
      .returning({ id: purchaseLines.id });
    ids.push(row.id);
    for (const a of l.aux ?? []) {
      await db.insert(purchaseLineAuxiliaries).values({
        lineId: row.id,
        auxiliaryQuantityTypeId: a.typeId,
        name: a.name,
        unitName: a.unitName,
        quantity: a.quantity,
      });
    }
  }
  return { documentId: doc.id, documentNumber: doc.documentNumber, lineIds: ids };
}

export async function invSale(
  db: Db,
  d: { customerId: string; date: string; createdAt: string; number?: string },
  lines: {
    specId: string;
    sourcePartnerId?: string | null;
    quantity: string;
    memo?: string;
    allocations?: { purchaseLineId: string; quantity: string }[];
    aux?: Aux[];
  }[],
) {
  const [doc] = await db
    .insert(salesDocuments)
    .values({
      documentNumber: d.number ?? uniq("S"),
      salesDate: d.date,
      customerId: d.customerId,
      roundingMethod: "floor",
      createdAt: at(d.createdAt),
    })
    .returning({ id: salesDocuments.id, documentNumber: salesDocuments.documentNumber });
  const ids: string[] = [];
  for (const [i, l] of lines.entries()) {
    const [row] = await db
      .insert(salesLines)
      .values({
        documentId: doc.id,
        lineNo: i + 1,
        specId: l.specId,
        sourcePartnerId: l.sourcePartnerId ?? null,
        quantity: l.quantity,
        unitPrice: "100",
        unitPriceTaxMode: "exclusive",
        taxCategoryId: REDUCED,
        lineAmount: 0,
        memo: l.memo ?? null,
      })
      .returning({ id: salesLines.id });
    ids.push(row.id);
    for (const [n, a] of (l.allocations ?? []).entries()) {
      await db.insert(salesLineAllocations).values({ salesLineId: row.id, ...a, sortOrder: n });
    }
    for (const a of l.aux ?? []) {
      await db.insert(salesLineAuxiliaries).values({
        lineId: row.id,
        auxiliaryQuantityTypeId: a.typeId,
        name: a.name,
        unitName: a.unitName,
        quantity: a.quantity,
      });
    }
  }
  return { documentId: doc.id, documentNumber: doc.documentNumber, lineIds: ids };
}

export async function invAdjust(
  db: Db,
  o: {
    specId: string;
    partnerId?: string | null;
    reason?: "stocktake" | "discard" | "weight_change" | "other";
    before: string;
    after: string;
    occurredAt: string;
    createdAt: string;
    memo?: string;
    aux?: (Aux & { before: string; after: string })[];
  },
) {
  const [a] = await db
    .insert(inventoryAdjustments)
    .values({
      specId: o.specId,
      partnerId: o.partnerId ?? null,
      reason: o.reason ?? "stocktake",
      quantityBefore: o.before,
      quantityAfter: o.after,
      quantityDelta: String(Number(o.after) - Number(o.before)),
      memo: o.memo ?? null,
      occurredAt: at(o.occurredAt),
      createdAt: at(o.createdAt),
    })
    .returning({ id: inventoryAdjustments.id });
  for (const x of o.aux ?? []) {
    await db.insert(inventoryAdjustmentAuxiliaries).values({
      adjustmentId: a.id,
      auxiliaryQuantityTypeId: x.typeId,
      name: x.name,
      unitName: x.unitName,
      before: x.before,
      after: x.after,
      delta: x.quantity,
    });
  }
  return a.id;
}
