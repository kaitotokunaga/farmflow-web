// 責務: 仕入の下書き（保存・削除・一覧・読み出し・件数）を実 Postgres で確かめる（ロールバックで後片付け）
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import type { Db } from "@/platform/db/client";
import { inventoryBalances, itemCategories, items, partners, purchaseDrafts, specs } from "@/platform/db/schema";
import { NOT_FOUND_MESSAGE } from "@/platform/errors";
import {
  draftForm,
  seedAuxiliaryType,
  seedCategory,
  seedPartner,
  seedSpecCategory,
  USER,
} from "@/testing/purchase-fixtures";
import { withRollback } from "@/testing/with-rollback";

import { DRAFT_COMPLETED_MESSAGE } from "../rules/purchase-draft";
import { defaultListFilter } from "../rules/purchase-list";
import {
  countOpenPurchaseDrafts,
  deletePurchaseDraft,
  getPurchaseDraft,
  listPurchaseDrafts,
  savePurchaseDraft,
} from "./purchase-drafts";
import { listPurchaseDocuments } from "./purchase-list";

const setCreatedAt = (db: Db, id: string, at: string) =>
  db
    .update(purchaseDrafts)
    .set({ createdAt: new Date(at) })
    .where(eq(purchaseDrafts.id, id));

describe("purchase drafts", () => {
  it("下書きを保存・更新・削除でき、一覧は未完了だけ新しい順。規格なしは「規格未定」", () =>
    withRollback(async (db) => {
      const s = await seedSpecCategory(db);
      const partnerId = await seedPartner(db);
      const [partner] = await db.select({ name: partners.name }).from(partners).where(eq(partners.id, partnerId));
      const before = await countOpenPurchaseDrafts(db);

      const a = await savePurchaseDraft(
        USER,
        draftForm({ categoryId: s.categoryId, partnerId, itemId: s.itemId, quantity: "12.50", unitPrice: "300" }),
        db,
      );
      const b = await savePurchaseDraft(USER, draftForm({ categoryId: s.categoryId, specId: s.specL }), db);
      await setCreatedAt(db, a.id, "2090-01-01T00:00:00Z");
      await setCreatedAt(db, b.id, "2090-01-02T00:00:00Z");
      expect(await countOpenPurchaseDrafts(db)).toBe(before + 2);

      const mine = (await listPurchaseDrafts(db)).filter((r) => [a.id, b.id].includes(r.id));
      expect(mine.map((r) => r.id)).toEqual([b.id, a.id]);
      expect(mine[1]).toMatchObject({
        createdBy: USER,
        categoryId: s.categoryId,
        partnerName: partner.name,
        itemLabel: `${s.itemName} 規格未定`,
        unitPriceText: "300",
      });
      // 数量は品目の単位つき
      expect(mine[1].quantityText).toMatch(/^12\.5単位T-/);
      // 規格を選べば品目もその規格の品目
      expect(mine[0]).toMatchObject({
        partnerName: null,
        itemLabel: `${s.itemName}：L`,
        quantityText: "",
        unitPriceText: "",
      });

      // 更新
      await savePurchaseDraft(
        USER,
        draftForm({ id: a.id, categoryId: s.categoryId, partnerId, specId: s.specL, quantity: "3", memo: "メモ" }),
        db,
      );
      expect(await getPurchaseDraft(a.id, db)).toEqual({
        id: a.id,
        completed: false,
        categoryId: s.categoryId,
        purchaseDate: null,
        partnerId,
        itemId: s.itemId,
        specId: s.specL,
        grossQuantity: "",
        quantity: "3",
        unitPrice: "",
        memo: "メモ",
        auxiliaries: {},
      });

      await deletePurchaseDraft(USER, a.id, db);
      expect(await getPurchaseDraft(a.id, db)).toBeNull();
      expect((await listPurchaseDrafts(db)).map((r) => r.id)).not.toContain(a.id);
      expect(await countOpenPurchaseDrafts(db)).toBe(before + 1);
      // 消した下書きは保存・削除できない
      await expect(savePurchaseDraft(USER, draftForm({ id: a.id, categoryId: s.categoryId }), db)).rejects.toThrow(
        DRAFT_COMPLETED_MESSAGE,
      );
      await expect(deletePurchaseDraft(USER, a.id, db)).rejects.toThrow(NOT_FOUND_MESSAGE);
    }));

  it("付帯は区分が付帯を使い、その区分の種類のときだけ。値は読み出しで種類ごと", () =>
    withRollback(async (db) => {
      const s = await seedSpecCategory(db);
      const aux = await seedAuxiliaryType(db, s.categoryId, "コンテナ", "個");
      const other = await seedCategory(db, { allowsAuxiliaryQuantity: true });
      const otherAux = await seedAuxiliaryType(db, other.categoryId, "箱", "個");
      const plain = await seedCategory(db);
      const plainAux = await seedAuxiliaryType(db, plain.categoryId, "袋", "枚");

      const { id } = await savePurchaseDraft(
        USER,
        draftForm({ categoryId: s.categoryId, auxiliaries: [{ typeId: aux.id, quantity: "4" }] }),
        db,
      );
      expect((await getPurchaseDraft(id, db))?.auxiliaries).toEqual({ [aux.id]: "4" });

      await expect(
        savePurchaseDraft(
          USER,
          draftForm({ categoryId: s.categoryId, auxiliaries: [{ typeId: otherAux.id, quantity: "1" }] }),
          db,
        ),
      ).rejects.toThrow(NOT_FOUND_MESSAGE);
      await expect(
        savePurchaseDraft(
          USER,
          draftForm({ categoryId: plain.categoryId, auxiliaries: [{ typeId: plainAux.id, quantity: "1" }] }),
          db,
        ),
      ).rejects.toThrow(NOT_FOUND_MESSAGE);
    }));

  it("存在しない区分・取引先・規格の下書きは notFound", () =>
    withRollback(async (db) => {
      const s = await seedSpecCategory(db);
      const other = await seedCategory(db);
      const missing = crypto.randomUUID();
      const reject = (o: Parameters<typeof draftForm>[0]) =>
        expect(savePurchaseDraft(USER, draftForm(o), db)).rejects.toThrow(NOT_FOUND_MESSAGE);
      await reject({ categoryId: missing });
      await reject({ categoryId: s.categoryId, partnerId: missing });
      await reject({ categoryId: s.categoryId, specId: missing });
      await reject({ categoryId: s.categoryId, itemId: missing });
      // 別の区分の規格・規格を使う区分の裏の規格・仕入先でない取引先
      await reject({ categoryId: s.categoryId, specId: other.specId });
      await reject({ categoryId: s.categoryId, specId: s.baseSpecId });
      await reject({
        categoryId: s.categoryId,
        partnerId: await seedPartner(db, { isSupplier: false, isCustomer: true }),
      });
    }));

  it("下書きの区分が停止しても listPurchaseDrafts と getPurchaseDraft は落ちず、続けて保存できる", () =>
    withRollback(async (db) => {
      const s = await seedSpecCategory(db);
      const partnerId = await seedPartner(db);
      const { id } = await savePurchaseDraft(
        USER,
        draftForm({ categoryId: s.categoryId, partnerId, specId: s.specL, quantity: "1" }),
        db,
      );
      await db.update(itemCategories).set({ isSuspended: true }).where(eq(itemCategories.id, s.categoryId));
      await db.update(partners).set({ isSuspended: true }).where(eq(partners.id, partnerId));
      await db.update(specs).set({ isSuspended: true }).where(eq(specs.id, s.specL));
      await db.update(items).set({ isSuspended: true }).where(eq(items.id, s.itemId));

      expect((await listPurchaseDrafts(db)).find((r) => r.id === id)).toMatchObject({ itemLabel: `${s.itemName}：L` });
      expect(await getPurchaseDraft(id, db)).toMatchObject({ categoryId: s.categoryId, specId: s.specL });
      // 停止したものも、今の下書きの値なら選べたまま
      await savePurchaseDraft(
        USER,
        draftForm({ id, categoryId: s.categoryId, partnerId, specId: s.specL, quantity: "2" }),
        db,
      );
      // 新しい下書きには使えない
      await expect(savePurchaseDraft(USER, draftForm({ categoryId: s.categoryId }), db)).rejects.toThrow(
        NOT_FOUND_MESSAGE,
      );
    }));

  it("下書きは在庫（inventory_balances）にも listPurchaseDocuments にも出ない", () =>
    withRollback(async (db) => {
      const c = await seedCategory(db);
      await savePurchaseDraft(
        USER,
        draftForm({
          categoryId: c.categoryId,
          purchaseDate: "2090-01-15",
          partnerId: await seedPartner(db),
          specId: c.specId,
          quantity: "10",
          unitPrice: "100",
        }),
        db,
      );
      expect(await db.select().from(inventoryBalances).where(eq(inventoryBalances.specId, c.specId))).toEqual([]);
      const docs = await listPurchaseDocuments(
        c.categoryId,
        { ...defaultListFilter("2090-01-15"), view: "documents" },
        db,
      );
      expect(docs.rows).toEqual([]);
      expect(docs.summary).toMatchObject({ count: 0 });
    }));
});
