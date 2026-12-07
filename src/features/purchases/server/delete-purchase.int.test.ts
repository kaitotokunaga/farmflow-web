// 責務: 仕入の削除（取消）を実 Postgres で確かめる（ロールバックで後片付け）
import { asc, eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { inventoryBalances, purchaseDocuments, purchaseDocumentVersions, settlementUnits } from "@/platform/db/schema";
import { CONFLICT_MESSAGE } from "@/platform/errors";
import { lineForm, purchaseForm, seedCategory, seedPartner, USER } from "@/testing/purchase-fixtures";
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

  it("支払に入っている仕入は拒み、何も変わらない", () =>
    withRollback(async (db) => {
      const c = await seedCategory(db);
      const partnerId = await seedPartner(db);
      const { id } = await savePurchase(
        USER,
        purchaseForm({ ...c, partnerId, lines: [lineForm({ specId: c.specId })] }),
        db,
      );
      const [u] = await db
        .insert(settlementUnits)
        .values({ side: "payable", unitNumber: "S-T-002", partnerId, name: "支払T", issueDate: "2090-01-31" })
        .returning({ id: settlementUnits.id });
      await db.update(purchaseDocuments).set({ settlementUnitId: u.id }).where(eq(purchaseDocuments.id, id));
      await expect(deletePurchase(USER, { id, version: 1 }, db)).rejects.toThrow(
        "支払 S-T-002 に入っているため、支払の画面ができるまで直せません。",
      );
      const [d] = await db.select().from(purchaseDocuments).where(eq(purchaseDocuments.id, id));
      expect(d).toMatchObject({ voidedAt: null, version: 1 });
    }));
});
