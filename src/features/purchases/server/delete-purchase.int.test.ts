// 責務: 仕入の削除（取消）を実 Postgres で確かめる（ロールバックで後片付け）
import { asc, eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { saveSettlementUnit } from "@/features/settlements";
import {
  inventoryBalances,
  purchaseDocuments,
  purchaseDocumentVersions,
  roundingRules,
  settlementUnits,
  settlementUnitVersions,
} from "@/platform/db/schema";
import { CONFLICT_MESSAGE } from "@/platform/errors";
import { lineForm, purchaseForm, seedCategory, seedPartner, USER } from "@/testing/purchase-fixtures";
import { settlementForm, STANDARD } from "@/testing/settlement-fixtures";
import { withRollback } from "@/testing/with-rollback";

import { defaultListFilter } from "../rules/purchase-list";
import { PurchaseSnapshot } from "../rules/version-snapshot";
import { deletePurchase } from "./delete-purchase";
import { listPurchaseDocuments } from "./purchase-list";
import { savePurchase } from "./save-purchase";

describe("deletePurchase", () => {
  it("取り消すと voided_at と版（voided）が入り、在庫と一覧から外れる。二度目は拒む", () =>
    withRollback(async (db) => {
      const c = await seedCategory(db);
      const partnerId = await seedPartner(db);
      const { id } = await savePurchase(
        USER,
        purchaseForm({ ...c, partnerId, lines: [lineForm({ specId: c.specId, quantity: "7" })] }),
        db,
      );
      expect(
        (await listPurchaseDocuments(c.categoryId, defaultListFilter("2090-01-15"), db)).rows.map((r) => r.id),
      ).toEqual([id]);

      await expect(deletePurchase(USER, { id, version: 2 }, db)).rejects.toThrow(CONFLICT_MESSAGE);
      await deletePurchase(USER, { id, version: 1 }, db);

      const [d] = await db.select().from(purchaseDocuments).where(eq(purchaseDocuments.id, id));
      expect(d.voidedAt).not.toBeNull();
      expect(d.version).toBe(2);
      const vs = await db
        .select()
        .from(purchaseDocumentVersions)
        .where(eq(purchaseDocumentVersions.documentId, id))
        .orderBy(asc(purchaseDocumentVersions.version));
      expect(vs.map((v) => v.change)).toEqual(["created", "voided"]);
      expect(PurchaseSnapshot.parse(vs[1].snapshot).voidedAt).not.toBeNull();
      expect(await db.select().from(inventoryBalances).where(eq(inventoryBalances.specId, c.specId))).toEqual([]);
      expect((await listPurchaseDocuments(c.categoryId, defaultListFilter("2090-01-15"), db)).rows).toEqual([]);

      await expect(deletePurchase(USER, { id, version: 2 }, db)).rejects.toThrow("この仕入は削除されています。");
    }));

  it("支払に入った仕入を削除すると所属が外れ、支払は残りの仕入で締め直され、そのあとも保存できる", () =>
    withRollback(async (db) => {
      const c = await seedCategory(db);
      const partnerId = await seedPartner(db);
      await db.insert(roundingRules).values({ target: "payable", method: "floor", effectiveFrom: "2090-01-01" });
      const purchase = (quantity: string) =>
        savePurchase(
          USER,
          purchaseForm({ ...c, partnerId, lines: [lineForm({ specId: c.specId, quantity, taxCategoryId: STANDARD })] }),
          db,
        );
      const gone = await purchase("10");
      const kept = await purchase("20");
      const form = (documentIds: string[], id: string | null = null, version: number | null = null) =>
        settlementForm({ side: "payable", partnerId, documentIds, issueDate: "2090-01-31", id, version });
      const u = await saveSettlementUnit(USER, form([gone.id, kept.id]), db);
      const unit = async () => (await db.select().from(settlementUnits).where(eq(settlementUnits.id, u.id)))[0];
      expect((await unit()).clearingAmount).toBe(3300);

      await deletePurchase(USER, { id: gone.id, version: 1 }, db);
      const [d] = await db.select().from(purchaseDocuments).where(eq(purchaseDocuments.id, gone.id));
      expect(d).toMatchObject({ settlementUnitId: null, version: 2 });
      expect(d.voidedAt).not.toBeNull();
      expect(await unit()).toMatchObject({ clearingAmount: 2200, version: 2 });
      const vs = await db
        .select()
        .from(settlementUnitVersions)
        .where(eq(settlementUnitVersions.unitId, u.id))
        .orderBy(asc(settlementUnitVersions.version));
      expect(vs.map((v) => v.change)).toEqual(["created", "reclosed"]);

      await saveSettlementUnit(USER, form([kept.id], u.id, 2), db);
      expect((await unit()).version).toBe(3);
    }));
});
