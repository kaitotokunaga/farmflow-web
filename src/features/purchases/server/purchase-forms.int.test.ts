// 責務: 仕入の読み出し（区分・詳細の値）を実 Postgres で確かめる（ロールバックで後片付け）
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { NON_TAXABLE_TAX_CATEGORY_ID } from "@/core/tax-categories";
import { saveSettlementUnit, setDeliveryStatus } from "@/features/settlements";
import { itemCategories, partners, priceRevisionLines, priceRevisions, roundingRules } from "@/platform/db/schema";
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
import { settlementForm } from "@/testing/settlement-fixtures";
import { withRollback } from "@/testing/with-rollback";

import { getPurchaseForm, listPurchaseCategories } from "./purchase-forms";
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

describe("getPurchaseForm", () => {
  it("新規: 区分の値・選べる仕入先と規格・付帯・単価の改定", () =>
    withRollback(async (db) => {
      const c = await seedCategory(db, {
        allowsAuxiliaryQuantity: true,
        pricingMode: "weight_settlement",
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
        statusResetWarning: false,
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

  it("要精算の確認: 支払は交付を見ず、交付済でも未決済なら出さない。決済済み（取引 0 円）なら出す", () =>
    withRollback(async (db) => {
      const c = await seedCategory(db);
      const partnerId = await seedPartner(db);
      await db.insert(roundingRules).values({ target: "payable", method: "floor", effectiveFrom: "2090-01-01" });
      const inUnit = async (unitPrice: string) => {
        const { id } = await savePurchase(
          USER,
          purchaseForm({ ...c, partnerId, lines: [lineForm({ specId: c.specId, unitPrice })] }),
          db,
        );
        const u = await saveSettlementUnit(
          USER,
          settlementForm({ side: "payable", partnerId, documentIds: [id], issueDate: "2090-01-31" }),
          db,
        );
        return { id, unitId: u.id };
      };
      const unpaid = await inUnit("100");
      await setDeliveryStatus(USER, { id: unpaid.unitId, version: 1, to: "delivered" }, db);
      expect((await getPurchaseForm(c.categoryId, unpaid.id, db))!.document!.statusResetWarning).toBe(false);

      const zero = await inUnit("0");
      expect((await getPurchaseForm(c.categoryId, zero.id, db))!.document!.statusResetWarning).toBe(true);
    }));
});
