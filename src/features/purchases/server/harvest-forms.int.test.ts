// 責務: 収穫の区分・品目：規格の候補・詳細のフォームの値を実 Postgres で確かめる（ロールバックで後片付け）
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import type { Db } from "@/platform/db/client";
import { itemCategories, items, partners, purchaseDocuments, specs } from "@/platform/db/schema";
import {
  harvestForm,
  harvestLine,
  lineForm,
  purchaseForm,
  seedAuxiliaryType,
  seedCategory,
  seedHarvestCategory,
  seedPartner,
  USER,
} from "@/testing/purchase-fixtures";
import { withRollback } from "@/testing/with-rollback";

import { defaultListFilter } from "../rules/purchase-list";
import { getHarvestForm, listHarvestCategories, listHarvestSpecs } from "./harvest-forms";
import { getPurchaseForm } from "./purchase-forms";
import { listPurchaseDocuments } from "./purchase-list";
import { saveHarvest } from "./save-harvest";
import { savePurchase } from "./save-purchase";

/** 規格を使う区分に、品目 1 つ・規格 2 つ（2L は停止）と裏の規格 */
async function seedSpecCategory(db: Db) {
  // seedCategory の品目は裏の規格だけなので、規格を使う区分では出ない
  const { categoryId, unitId } = await seedHarvestCategory(db, { usesSpecs: true, sortOrder: -1 });
  const c = { id: categoryId };
  const [i] = await db
    .insert(items)
    .values({ categoryId: c.id, name: `紅はるか-${crypto.randomUUID().slice(0, 4)}`, unitId })
    .returning({ id: items.id, name: items.name });
  const [base, m, l2] = await db
    .insert(specs)
    .values([
      { itemId: i.id, name: "base", isBase: true },
      { itemId: i.id, name: "M", sortOrder: 1 },
      { itemId: i.id, name: "2L", sortOrder: 2, isSuspended: true },
    ])
    .returning({ id: specs.id });
  return { categoryId: c.id, itemName: i.name, baseId: base.id, mId: m.id, l2Id: l2.id };
}

describe("listHarvestCategories・listHarvestSpecs", () => {
  it("区分は収穫 ON・停止でない・調整項目でないものだけ。品目：規格は停止も含み、規格を使う区分は裏の規格を出さない", () =>
    withRollback(async (db) => {
      const on = await seedHarvestCategory(db);
      const off = await seedCategory(db);
      const stopped = await seedHarvestCategory(db, { isSuspended: true });
      // 調整項目は収穫 ON にできない（DB の検査）
      const adj = await seedCategory(db, { allowsSettlementAdjustment: true, tracksInventory: false });
      const s = await seedSpecCategory(db);
      const ids = (await listHarvestCategories(db)).map((c) => c.id);
      expect(ids).toContain(on.categoryId);
      expect(ids.indexOf(s.categoryId)).toBeLessThan(ids.indexOf(on.categoryId));
      for (const c of [off, stopped, adj]) expect(ids).not.toContain(c.categoryId);

      expect(await listHarvestSpecs(s.categoryId, db)).toEqual([
        { id: s.mId, label: `${s.itemName}：M` },
        { id: s.l2Id, label: `${s.itemName}：2L` },
      ]);
      const [base] = await listHarvestSpecs(on.categoryId, db);
      expect(base.id).toBe(on.specId);
      expect(base.label).not.toContain("：");
    }));
});

describe("getHarvestForm", () => {
  it("新規: 対象の区分・規格・付帯、自社の名前、端数は切り捨て", () =>
    withRollback(async (db) => {
      const on = await seedHarvestCategory(db, { allowsAuxiliaryQuantity: true });
      const type = await seedAuxiliaryType(db, on.categoryId, "コンテナ", "個");
      const off = await seedCategory(db);
      const s = await seedSpecCategory(db);
      const f = (await getHarvestForm(null, db))!;
      const [company] = await db.select().from(partners).where(eq(partners.isSystemCompany, true));
      expect(f.companyName).toBe(company.name);
      expect(f.roundingMethod).toBe("floor");
      expect(f.document).toBeNull();
      expect(f.categories).toContainEqual({
        id: on.categoryId,
        name: expect.any(String),
        allowsAuxiliaryQuantity: true,
        pricingMode: "standard",
      });
      const specIds = f.specs.map((x) => x.id);
      expect(specIds).toContain(on.specId);
      expect(specIds).toContain(s.mId);
      for (const id of [off.specId, s.baseId, s.l2Id]) expect(specIds).not.toContain(id);
      expect(f.auxiliaryTypes).toContainEqual({
        id: type.id,
        categoryId: on.categoryId,
        name: "コンテナ",
        unitName: expect.any(String),
      });
    }));

  it("既存: 明細の値。止めた区分・規格も今の明細にあれば選択肢に残る", () =>
    withRollback(async (db) => {
      const c = await seedHarvestCategory(db);
      const { id } = await saveHarvest(
        USER,
        harvestForm({ lines: [harvestLine({ specId: c.specId, quantity: "3", unitPrice: "33.5" })] }),
        db,
      );
      await db.update(itemCategories).set({ isSuspended: true }).where(eq(itemCategories.id, c.categoryId));
      // 既存は保存済みの端数処理で計算し直す（WinUI HarvestDetailPage）
      await db.update(purchaseDocuments).set({ roundingMethod: "ceiling" }).where(eq(purchaseDocuments.id, id));
      const f = (await getHarvestForm(id, db))!;
      expect(f.roundingMethod).toBe("ceiling");
      expect(f.document).toMatchObject({ id, version: 1, documentNumber: "H-209201-001", voided: false });
      expect(f.document!.lines).toMatchObject([
        { categoryId: c.categoryId, specId: c.specId, quantity: "3", unitPrice: "33.5", lineAmount: 100 },
      ]);
      expect(f.categories.map((x) => x.id)).toContain(c.categoryId);
      expect(f.specs.map((x) => x.id)).toContain(c.specId);
    }));

  it("仕入の ID で getHarvestForm は null、収穫の ID で getPurchaseForm は null、収穫は仕入一覧に出ない", () =>
    withRollback(async (db) => {
      const p = await seedCategory(db, { allowsOwnHarvest: true });
      const partnerId = await seedPartner(db);
      const purchase = await savePurchase(
        USER,
        purchaseForm({ ...p, partnerId, purchaseDate: "2092-01-10", lines: [lineForm({ specId: p.specId })] }),
        db,
      );
      const harvest = await saveHarvest(USER, harvestForm({ lines: [harvestLine({ specId: p.specId })] }), db);
      expect(await getHarvestForm(purchase.id, db)).toBeNull();
      expect(await getHarvestForm(crypto.randomUUID(), db)).toBeNull();
      expect(await getPurchaseForm(p.categoryId, harvest.id, db)).toBeNull();
      const listed = await listPurchaseDocuments(p.categoryId, defaultListFilter("2092-01-15"), db);
      expect(listed.rows.map((r) => r.id)).toEqual([purchase.id]);
    }));
});
