// 責務: 紐づけのある仕入明細の守り（消す・規格を変える・取消を拒む）と、紐づいた販売の読み出しを実 Postgres で確かめる（ロールバックで後片付け）
import { asc, eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { Decimal } from "@/core/decimal";
import type { Db } from "@/platform/db/client";
import { purchaseLines, salesLineAllocations, specs } from "@/platform/db/schema";
import {
  insertSale,
  lineForm,
  purchaseForm,
  seedCategory,
  seedPartner,
  seedSpec,
  USER,
} from "@/testing/purchase-fixtures";
import { withRollback } from "@/testing/with-rollback";

import { allocatedLineMessage } from "../rules/purchase-input";
import { deletePurchase } from "./delete-purchase";
import { getPurchaseForm } from "./purchase-forms";
import { savePurchase } from "./save-purchase";
import { readSupplierFlow } from "./supplier-flow";

const weight = (specId: string, id: string | null = null) =>
  lineForm({ id, specId, pricingMode: "weight_settlement", grossQuantity: "100", quantity: "", unitPrice: "0" });

/** 明細 2 つの仕入（紐づけは 1 つ目の明細に `sale` で足す） */
async function setup(db: Db) {
  const c = await seedCategory(db, { pricingMode: "weight_settlement", splitInventoryBySupplier: true });
  const otherSpec = await seedSpec(db, c.categoryId, c.unitId);
  const partnerId = await seedPartner(db);
  const customerId = await seedPartner(db, { name: "得意先T", isSupplier: false, isCustomer: true });
  const saved = await savePurchase(
    USER,
    purchaseForm({ categoryId: c.categoryId, partnerId, lines: [weight(c.specId), weight(c.specId)] }),
    db,
  );
  const [linked, free] = await db
    .select({ id: purchaseLines.id })
    .from(purchaseLines)
    .where(eq(purchaseLines.documentId, saved.id))
    .orderBy(asc(purchaseLines.lineNo));
  const sale = async (documentNumber: string, quantity: string, voided = false) => {
    const [lineId] = await insertSale(db, { documentNumber, salesDate: "2090-01-20", customerId, voided }, [
      { specId: c.specId, sourcePartnerId: partnerId, quantity },
    ]);
    await db
      .insert(salesLineAllocations)
      .values({ salesLineId: lineId, purchaseLineId: linked.id, quantity, sortOrder: 0 });
    return lineId;
  };
  const edit = (lines: ReturnType<typeof weight>[]) =>
    savePurchase(USER, purchaseForm({ categoryId: c.categoryId, partnerId, id: saved.id, version: 1, lines }), db);
  return { c, otherSpec, partnerId, saved, linked: linked.id, free: free.id, sale, edit };
}

describe("紐づけのある仕入明細の守り", () => {
  it("消せない・規格を変えられない（取り消した販売は数えない）。紐づけの無い明細はこれまでどおり消せる", () =>
    withRollback(async (db) => {
      const s = await setup(db);
      await s.sale("S-T-1", "60");
      await s.sale("S-T-VOID", "10", true);

      await expect(s.edit([weight(s.c.specId, s.free)])).rejects.toThrow(allocatedLineMessage("消せません", ["S-T-1"]));
      await expect(s.edit([weight(s.otherSpec, s.linked), weight(s.c.specId, s.free)])).rejects.toThrow(
        allocatedLineMessage("規格を変えられません", ["S-T-1"]),
      );
      // 紐づけの無い明細は消せる
      await s.edit([weight(s.c.specId, s.linked)]);
      expect(await db.select().from(purchaseLines).where(eq(purchaseLines.documentId, s.saved.id))).toHaveLength(1);
    }));

  it("取り消した販売の紐づけだけなら、消せる", () =>
    withRollback(async (db) => {
      const s = await setup(db);
      await s.sale("S-T-VOID", "10", true);
      await s.edit([weight(s.c.specId, s.free)]);
      expect(await db.select().from(salesLineAllocations)).toEqual([]);
    }));

  it("仕入の取消を拒む", () =>
    withRollback(async (db) => {
      const s = await setup(db);
      await s.sale("S-T-1", "60");
      await s.sale("S-T-2", "20");
      await expect(deletePurchase(USER, { id: s.saved.id, version: 1 }, db)).rejects.toThrow(
        allocatedLineMessage("仕入を削除できません", ["S-T-1", "S-T-2"]),
      );
    }));
});

describe("紐づいた販売の読み出し", () => {
  it("getPurchaseForm と流れの行が、紐づいた販売（取り消していないもの）を返す", () =>
    withRollback(async (db) => {
      const s = await setup(db);
      const l1 = await s.sale("S-T-1", "60");
      await s.sale("S-T-VOID", "10", true);
      const l2 = await s.sale("S-T-2", "20.5");

      const form = (await getPurchaseForm(s.c.categoryId, s.saved.id, db))!;
      const [a, b] = form.document!.lines;
      expect(a.linkedSales.map((x) => [x.salesLineId, x.documentNumber, x.customerName, x.quantity])).toEqual([
        [l1, "S-T-1", "得意先T", "60"],
        [l2, "S-T-2", "得意先T", "20.5"],
      ]);
      expect(a.linkedSales[0].salesDocumentId).toEqual(expect.any(String));
      expect(b.linkedSales).toEqual([]);

      const [{ itemId }] = await db.select({ itemId: specs.itemId }).from(specs).where(eq(specs.id, s.c.specId));
      const flow = await readSupplierFlow({ partnerId: s.partnerId, itemId, from: "2090-01-01", to: "2090-12-31" }, db);
      const row = flow.purchases.find((r) => r.lineId === s.linked)!;
      expect(row.linkedSales.length).toBe(2);
      expect(row.linkedSales.reduce((t, x) => t.add(Decimal.parse(x.quantity)), Decimal.ZERO).toKey()).toBe("80.5");
      expect(flow.purchases.find((r) => r.lineId === s.free)!.linkedSales).toEqual([]);
    }));
});
