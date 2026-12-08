// 責務: クイック仕入の読み出し（区分・選択肢・最近使った順）を実 Postgres で確かめる（ロールバックで後片付け）
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import type { Db } from "@/platform/db/client";
import { specs } from "@/platform/db/schema";
import { lineForm, purchaseForm, seedCategory, seedPartner, seedSpec, USER } from "@/testing/purchase-fixtures";
import { withRollback } from "@/testing/with-rollback";

import { deletePurchase } from "./delete-purchase";
import { getQuickPurchaseData } from "./quick-purchase";
import { savePurchase } from "./save-purchase";

const buy = (db: Db, categoryId: string, partnerId: string, specId: string, purchaseDate: string) =>
  savePurchase(USER, purchaseForm({ categoryId, partnerId, purchaseDate, lines: [lineForm({ specId })] }), db);

describe("getQuickPurchaseData", () => {
  it("区分なしは区分の一覧だけ", () =>
    withRollback(async (db) => {
      const c = await seedCategory(db);
      const d = await getQuickPurchaseData(null, db);
      expect(d.categories.map((x) => x.id)).toContain(c.categoryId);
      expect(d).toMatchObject({ form: null, recentPartnerIds: [], recentSpecIds: [] });
    }));

  it("最近使った仕入先・規格の順は、その区分の取消していない仕入の明細の新しい順", () =>
    withRollback(async (db) => {
      const c = await seedCategory(db);
      const spec2 = await seedSpec(db, c.categoryId, c.unitId);
      const spec3 = await seedSpec(db, c.categoryId, c.unitId);
      const [p1, p2, p3] = [await seedPartner(db), await seedPartner(db), await seedPartner(db)];
      const other = await seedCategory(db);

      await buy(db, c.categoryId, p1, c.specId, "2090-01-10");
      await buy(db, c.categoryId, p2, spec2, "2090-01-20");
      await buy(db, c.categoryId, p1, c.specId, "2090-01-05");
      // 取消した仕入・別の区分の仕入は数えない
      const voided = await buy(db, c.categoryId, p3, spec3, "2090-02-01");
      await deletePurchase(USER, { id: voided.id, version: 1 }, db);
      await buy(db, other.categoryId, p3, other.specId, "2090-03-01");

      const d = await getQuickPurchaseData(c.categoryId, db);
      expect(d.recentPartnerIds).toEqual([p2, p1]);
      expect(d.recentSpecIds).toEqual([spec2, c.specId]);
      // 選択肢は getPurchaseForm と同じ。規格には品目 ID が付く
      expect(d.form?.category.id).toBe(c.categoryId);
      const [s] = await db.select({ itemId: specs.itemId }).from(specs).where(eq(specs.id, spec3));
      expect(d.form?.specs.find((x) => x.id === spec3)?.itemId).toBe(s.itemId);
    }));
});
