// 責務: 仕入の読み出し（区分・一覧・詳細の値）を実 Postgres で確かめる（ロールバックで後片付け）
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { NON_TAXABLE_TAX_CATEGORY_ID } from "@/core/tax-categories";
import {
  itemCategories,
  partners,
  priceRevisionLines,
  priceRevisions,
  purchaseDocuments,
  purchaseLines,
} from "@/platform/db/schema";
import {
  lineForm,
  purchaseForm,
  REDUCED,
  seedAuxiliaryType,
  seedCategory,
  seedPartner,
  seedSpec,
  USER,
} from "@/testing/purchase-fixtures";
import { withRollback } from "@/testing/with-rollback";

import { getPurchaseForm, listPurchaseCategories, listPurchases } from "./purchase-forms";
import { savePurchase } from "./save-purchase";

describe("listPurchaseCategories", () => {
  it("利用停止と調整項目の区分を除く", () =>
    withRollback(async (db) => {
      const a = await seedCategory(db);
      const stopped = await seedCategory(db, { isSuspended: true });
      const adj = await seedCategory(db, { allowsSettlementAdjustment: true, tracksInventory: false });
      const ids = (await listPurchaseCategories(db)).map((c) => c.id);
      expect(ids).toContain(a.categoryId);
      expect(ids).not.toContain(stopped.categoryId);
      expect(ids).not.toContain(adj.categoryId);
    }));
});

describe("listPurchases", () => {
  it("区分の混ざった仕入は両方の区分に出て、収穫・別の月は出ない。行の値", () =>
    withRollback(async (db) => {
      const a = await seedCategory(db);
      const b = await seedCategory(db, { pricingMode: "weight_settlement" });
      const partnerId = await seedPartner(db, { name: "仕入先リストT" });
      const mixed = await savePurchase(
        USER,
        purchaseForm({
          categoryId: a.categoryId,
          partnerId,
          purchaseDate: "2090-01-10",
          lines: [lineForm({ specId: a.specId, quantity: "2", unitPrice: "100" })],
        }),
        db,
      );
      // 旧から移した混在の仕入（画面からは作れないので直接足す）
      await db.insert(purchaseLines).values({
        documentId: mixed.id,
        lineNo: 2,
        specId: b.specId,
        partnerId,
        grossQuantity: "5",
        inboundQuantity: "5",
        unitPrice: "10",
        unitPriceTaxMode: "inclusive",
        taxCategoryId: REDUCED,
      });
      const onlyA = await savePurchase(
        USER,
        purchaseForm({
          categoryId: a.categoryId,
          partnerId,
          purchaseDate: "2090-01-20",
          lines: [lineForm({ specId: a.specId })],
        }),
        db,
      );
      await savePurchase(
        USER,
        purchaseForm({
          categoryId: a.categoryId,
          partnerId,
          purchaseDate: "2090-02-01",
          lines: [lineForm({ specId: a.specId })],
        }),
        db,
      );
      const [harvest] = await db
        .insert(purchaseDocuments)
        .values({ kind: "harvest", documentNumber: "H-T-001", purchaseDate: "2090-01-05", roundingMethod: "floor" })
        .returning({ id: purchaseDocuments.id });
      await db.insert(purchaseLines).values({
        documentId: harvest.id,
        lineNo: 1,
        specId: a.specId,
        partnerId,
        inboundQuantity: "1",
        quantity: "1",
        unitPrice: "0",
        unitPriceTaxMode: "exclusive",
        taxCategoryId: REDUCED,
        lineAmount: 0,
      });

      const listA = await listPurchases(a.categoryId, "2090-01", 1, db);
      expect(listA.hasNext).toBe(false);
      expect(listA.rows.map((r) => r.id)).toEqual([onlyA.id, mixed.id]);
      expect(listA.rows[1]).toEqual({
        id: mixed.id,
        documentNumber: mixed.documentNumber,
        purchaseDate: "2090-01-10",
        partnerName: "仕入先リストT",
        totalLines: ["未確定"],
        weightStatus: "unconfirmed",
        settled: false,
      });
      expect(listA.rows[0]).toMatchObject({ totalLines: ["外税 1,000 円"], weightStatus: "not_applicable" });
      expect((await listPurchases(b.categoryId, "2090-01", 1, db)).rows.map((r) => r.id)).toEqual([mixed.id]);
    }));

  it("1 ページ 50 件でページを送る", () =>
    withRollback(async (db) => {
      const a = await seedCategory(db);
      const partnerId = await seedPartner(db);
      const docs = await db
        .insert(purchaseDocuments)
        .values(
          Array.from({ length: 51 }, (_, i) => ({
            kind: "purchase" as const,
            documentNumber: `P-209004-T${String(i).padStart(3, "0")}`,
            purchaseDate: "2090-04-01",
            partnerId,
            roundingMethod: "floor" as const,
          })),
        )
        .returning({ id: purchaseDocuments.id });
      await db.insert(purchaseLines).values(
        docs.map((d) => ({
          documentId: d.id,
          lineNo: 1,
          specId: a.specId,
          partnerId,
          grossQuantity: "1",
          inboundQuantity: "1",
          quantity: "1",
          unitPrice: "1",
          unitPriceTaxMode: "exclusive" as const,
          taxCategoryId: REDUCED,
          lineAmount: 1,
        })),
      );
      const p1 = await listPurchases(a.categoryId, "2090-04", 1, db);
      const p2 = await listPurchases(a.categoryId, "2090-04", 2, db);
      expect([p1.rows.length, p1.hasNext, p2.rows.length, p2.hasNext]).toEqual([50, true, 1, false]);
      expect(p1.rows[0].documentNumber).toBe("P-209004-T050");
      expect(p2.rows[0].documentNumber).toBe("P-209004-T000");
    }));
});

describe("getPurchaseForm", () => {
  it("新規: 区分の値・選べる仕入先と規格・付帯・単価の改定", () =>
    withRollback(async (db) => {
      const c = await seedCategory(db, {
        allowsAuxiliaryQuantity: true,
        pricingMode: "weight_settlement",
        requiresStrictInboundQuantity: true,
      });
      const stoppedSpec = await seedSpec(db, c.categoryId, c.unitId, { specSuspended: true });
      const active = await seedPartner(db);
      const stopped = await seedPartner(db, { isSuspended: true });
      const customer = await seedPartner(db, { isSupplier: false, isCustomer: true });
      const aux = await seedAuxiliaryType(db, c.categoryId, "コンテナ", "個");
      const [rev] = await db
        .insert(priceRevisions)
        .values({ effectiveFrom: "2090-01-01" })
        .returning({ id: priceRevisions.id });
      await db.insert(priceRevisionLines).values({ revisionId: rev.id, specId: c.specId, purchaseUnitPrice: 120 });

      const f = (await getPurchaseForm(c.categoryId, null, db))!;
      expect(f.category).toMatchObject({
        id: c.categoryId,
        pricingMode: "weight_settlement",
        requiresStrictInboundQuantity: true,
        allowsAuxiliaryQuantity: true,
        defaultTaxCategoryId: REDUCED,
      });
      expect(f.document).toBeNull();
      const partnerIds = f.partners.map((p) => p.id);
      expect(partnerIds).toContain(active);
      expect(partnerIds).not.toContain(stopped);
      expect(partnerIds).not.toContain(customer);
      expect(f.specs.map((s) => s.id)).toEqual([c.specId]);
      expect(f.specs[0].unitName).toMatch(/^単位T/);
      expect(f.specs.map((s) => s.id)).not.toContain(stoppedSpec);
      expect(f.auxiliaryTypes).toEqual([
        expect.objectContaining({ id: aux.id, categoryId: c.categoryId, name: "コンテナ" }),
      ]);
      expect(f.prices).toContainEqual({
        effectiveFrom: "2090-01-01",
        specId: c.specId,
        purchaseUnitPrice: 120,
        salesUnitPrice: null,
      });
      expect(f.taxCategories.map((t) => t.id)).toContain(NON_TAXABLE_TAX_CATEGORY_ID);
    }));

  it("既存: 停止した仕入先・規格も今のものは含み、その区分の明細が無ければ null", () =>
    withRollback(async (db) => {
      const c = await seedCategory(db);
      const other = await seedCategory(db);
      const partnerId = await seedPartner(db);
      const { id, documentNumber } = await savePurchase(
        USER,
        purchaseForm({ ...c, partnerId, lines: [lineForm({ specId: c.specId, quantity: "2", unitPrice: "3.5" })] }),
        db,
      );
      await db.update(partners).set({ isSuspended: true }).where(eq(partners.id, partnerId));
      await db.update(itemCategories).set({ isSuspended: true }).where(eq(itemCategories.id, c.categoryId));

      const f = (await getPurchaseForm(c.categoryId, id, db))!;
      expect(f.partners.map((p) => p.id)).toContain(partnerId);
      expect(f.specs.map((s) => s.id)).toContain(c.specId);
      expect(f.document).toMatchObject({
        id,
        version: 1,
        documentNumber,
        purchaseDate: "2090-01-15",
        partnerId,
        voided: false,
        settlementUnitNumber: null,
        roundingMethod: "floor",
      });
      expect(f.document!.lines[0]).toMatchObject({
        categoryId: c.categoryId,
        specId: c.specId,
        quantity: "2",
        unitPrice: "3.5",
        lineAmount: 7,
      });
      expect(await getPurchaseForm(other.categoryId, id, db)).toBeNull();
    }));
});
