// 責務: 収穫の保存・取消（採番・自社・非課税・切り捨て・在庫・拒む場合）を実 Postgres で確かめる（ロールバックで後片付け）
import { asc, eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { NON_TAXABLE_TAX_CATEGORY_ID } from "@/core/tax-categories";
import type { Db } from "@/platform/db/client";
import {
  inventoryBalances,
  itemCategories,
  partners,
  purchaseDocuments,
  purchaseDocumentVersions,
  purchaseLines,
} from "@/platform/db/schema";
import { BusinessError, CONFLICT_MESSAGE, NOT_FOUND_MESSAGE } from "@/platform/errors";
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

import { defaultHarvestFilter } from "../rules/harvest-list";
import { COMPANY_PARTNER_MISSING } from "../rules/harvest-input";
import { VOIDED_MESSAGE } from "../rules/purchase-input";
import { PurchaseSnapshot } from "../rules/version-snapshot";
import { deleteHarvest, deletePurchase } from "./delete-purchase";
import { listHarvests } from "./harvest-list";
import { saveHarvest } from "./save-harvest";
import { savePurchase } from "./save-purchase";

const doc = async (db: Db, id: string) =>
  (await db.select().from(purchaseDocuments).where(eq(purchaseDocuments.id, id)))[0];
const linesOf = (db: Db, id: string) =>
  db.select().from(purchaseLines).where(eq(purchaseLines.documentId, id)).orderBy(asc(purchaseLines.lineNo));
const stock = async (db: Db, specId: string) =>
  (await db.select().from(inventoryBalances).where(eq(inventoryBalances.specId, specId)))[0]?.quantity ?? null;
const companyId = async (db: Db) =>
  (await db.select({ id: partners.id }).from(partners).where(eq(partners.isSystemCompany, true)))[0].id;

describe("saveHarvest", () => {
  it("保存すると H- の番号・自社の仕入先・非課税・切り捨ての原価金額・入庫数量 = 数量・版 1 が入り、在庫が増える", () =>
    withRollback(async (db) => {
      const c = await seedHarvestCategory(db);
      const r = await saveHarvest(
        USER,
        harvestForm({ memo: "朝どり", lines: [harvestLine({ specId: c.specId, quantity: "3", unitPrice: "33.5" })] }),
        db,
      );
      expect(r).toEqual({ id: r.id, version: 1, documentNumber: "H-209201-001" });
      const company = await companyId(db);
      expect(await doc(db, r.id)).toMatchObject({
        kind: "harvest",
        documentNumber: "H-209201-001",
        purchaseDate: "2092-01-15",
        partnerId: company,
        settlementUnitId: null,
        roundingMethod: "floor",
        memo: "朝どり",
        version: 1,
      });
      const [l] = await linesOf(db, r.id);
      expect(l).toMatchObject({
        lineNo: 1,
        partnerId: company,
        taxCategoryId: NON_TAXABLE_TAX_CATEGORY_ID,
        lineAmount: 100,
        unitPriceTaxMode: "exclusive",
      });
      expect(Number(l.quantity)).toBe(3);
      expect(Number(l.grossQuantity)).toBe(3);
      expect(Number(l.inboundQuantity)).toBe(3);
      expect(Number(l.unitPrice)).toBe(33.5);
      expect(Number(await stock(db, c.specId))).toBe(3);
      const vs = await db.select().from(purchaseDocumentVersions).where(eq(purchaseDocumentVersions.documentId, r.id));
      expect(vs.map((v) => [v.version, v.change])).toEqual([[1, "created"]]);
      expect(PurchaseSnapshot.parse(vs[0].snapshot)).toMatchObject({ kind: "harvest", documentNumber: "H-209201-001" });
    }));

  it("編集で収穫日の月を変えると H- が付き直り、P- の連番は進まない", () =>
    withRollback(async (db) => {
      const c = await seedHarvestCategory(db);
      const { id } = await saveHarvest(USER, harvestForm({ lines: [harvestLine({ specId: c.specId })] }), db);
      const lineId = (await linesOf(db, id))[0].id;
      const edit = (version: number, purchaseDate: string) =>
        saveHarvest(
          USER,
          harvestForm({
            id,
            version,
            purchaseDate,
            lines: [harvestLine({ id: lineId, specId: c.specId, quantity: "4" })],
          }),
          db,
        );

      expect(await edit(1, "2092-01-20")).toEqual({ id, version: 2, documentNumber: "H-209201-001" });
      await expect(edit(1, "2092-01-21")).rejects.toThrow(CONFLICT_MESSAGE);
      expect(await edit(2, "2092-03-05")).toEqual({ id, version: 3, documentNumber: "H-209203-001" });
      expect(await linesOf(db, id)).toMatchObject([{ id: lineId, lineNo: 1 }]);
      expect(Number(await stock(db, c.specId))).toBe(4);

      // 仕入は同じ月でも 001 から
      const p = await seedCategory(db);
      const partnerId = await seedPartner(db);
      const purchase = await savePurchase(
        USER,
        purchaseForm({ ...p, partnerId, purchaseDate: "2092-03-10", lines: [lineForm({ specId: p.specId })] }),
        db,
      );
      expect(purchase.documentNumber).toBe("P-209203-001");
    }));

  it("収穫 OFF・停止・調整項目の区分の規格、付帯 OFF の区分の付帯、仕入の ID は notFound", () =>
    withRollback(async (db) => {
      const rejected = (p: Promise<unknown>) => expect(p).rejects.toThrow(NOT_FOUND_MESSAGE);
      const off = await seedCategory(db);
      const stopped = await seedHarvestCategory(db, { isSuspended: true });
      // 調整項目は収穫 ON にできない（DB の検査）
      const adj = await seedCategory(db, { allowsSettlementAdjustment: true, tracksInventory: false });
      for (const c of [off, stopped, adj])
        await rejected(saveHarvest(USER, harvestForm({ lines: [harvestLine({ specId: c.specId })] }), db));

      const noAux = await seedHarvestCategory(db);
      const type = await seedAuxiliaryType(db, noAux.categoryId, "コンテナ", "個");
      await rejected(
        saveHarvest(
          USER,
          harvestForm({
            lines: [harvestLine({ specId: noAux.specId, auxiliaries: [{ typeId: type.id, quantity: "1" }] })],
          }),
          db,
        ),
      );
      const withAux = await seedHarvestCategory(db, { allowsAuxiliaryQuantity: true });
      const auxType = await seedAuxiliaryType(db, withAux.categoryId, "コンテナ", "個");
      const ok = await saveHarvest(
        USER,
        harvestForm({
          lines: [harvestLine({ specId: withAux.specId, auxiliaries: [{ typeId: auxType.id, quantity: "2" }] })],
        }),
        db,
      );
      expect(ok.documentNumber).toBe("H-209201-001");

      const p = await seedCategory(db);
      const partnerId = await seedPartner(db);
      const purchase = await savePurchase(
        USER,
        purchaseForm({ ...p, partnerId, lines: [lineForm({ specId: p.specId })] }),
        db,
      );
      const h = await seedHarvestCategory(db);
      await rejected(
        saveHarvest(USER, harvestForm({ id: purchase.id, version: 1, lines: [harvestLine({ specId: h.specId })] }), db),
      );
      // 仕入の明細 id を収穫に持ち込めない
      const purchaseLineId = (await linesOf(db, purchase.id))[0].id;
      await rejected(
        saveHarvest(
          USER,
          harvestForm({ id: ok.id, version: 1, lines: [harvestLine({ id: purchaseLineId, specId: withAux.specId })] }),
          db,
        ),
      );
    }));

  it("取消済みは今の仕入と同じ誤り。保存済みの明細の規格は区分を止めても残せる", () =>
    withRollback(async (db) => {
      const c = await seedHarvestCategory(db);
      const { id } = await saveHarvest(USER, harvestForm({ lines: [harvestLine({ specId: c.specId })] }), db);
      const lineId = (await linesOf(db, id))[0].id;
      await db.update(itemCategories).set({ isSuspended: true }).where(eq(itemCategories.id, c.categoryId));
      const kept = await saveHarvest(
        USER,
        harvestForm({ id, version: 1, lines: [harvestLine({ id: lineId, specId: c.specId, quantity: "2" })] }),
        db,
      );
      expect(kept.version).toBe(2);

      await deleteHarvest(USER, { id, version: 2 }, db);
      await expect(
        saveHarvest(USER, harvestForm({ id, version: 3, lines: [harvestLine({ id: lineId, specId: c.specId })] }), db),
      ).rejects.toThrow(VOIDED_MESSAGE);
    }));

  it("既存は保存済みの端数処理で原価金額を計算し直し、端数処理は変えない（WinUI HarvestDetailPage）", () =>
    withRollback(async (db) => {
      const c = await seedHarvestCategory(db);
      const { id } = await saveHarvest(USER, harvestForm({ lines: [harvestLine({ specId: c.specId })] }), db);
      await db.update(purchaseDocuments).set({ roundingMethod: "ceiling" }).where(eq(purchaseDocuments.id, id));
      const lineId = (await linesOf(db, id))[0].id;
      await saveHarvest(
        USER,
        harvestForm({
          id,
          version: 1,
          lines: [harvestLine({ id: lineId, specId: c.specId, quantity: "3", unitPrice: "33.5" })],
        }),
        db,
      );
      expect((await doc(db, id)).roundingMethod).toBe("ceiling");
      expect((await linesOf(db, id))[0].lineAmount).toBe(101);
    }));

  // WinUI HarvestDocumentUseCaseTests.Save_harvest_keeps_optional_delivery_date（年はテストの範囲の 2092 に読み替え）
  it("納品日は任意で、保存し直して null にすると null に戻る", () =>
    withRollback(async (db) => {
      const c = await seedHarvestCategory(db);
      const lines = (id: string | null = null) => [harvestLine({ id, specId: c.specId })];
      const { id } = await saveHarvest(
        USER,
        harvestForm({ purchaseDate: "2092-08-21", deliveryDate: "2092-08-23", lines: lines() }),
        db,
      );
      expect(await doc(db, id)).toMatchObject({ purchaseDate: "2092-08-21", deliveryDate: "2092-08-23" });
      const lineId = (await linesOf(db, id))[0].id;
      await saveHarvest(
        USER,
        harvestForm({ id, version: 1, purchaseDate: "2092-08-21", deliveryDate: null, lines: lines(lineId) }),
        db,
      );
      expect((await doc(db, id)).deliveryDate).toBeNull();
    }));

  it("自社の取引先が無ければ BusinessError", () =>
    withRollback(async (db) => {
      const c = await seedHarvestCategory(db);
      await db
        .update(partners)
        .set({ isSystemCompany: false, isSupplier: true })
        .where(eq(partners.isSystemCompany, true));
      const p = saveHarvest(USER, harvestForm({ lines: [harvestLine({ specId: c.specId })] }), db);
      await expect(p).rejects.toThrow(COMPANY_PARTNER_MISSING);
      await expect(p).rejects.toBeInstanceOf(BusinessError);
    }));
});

describe("deleteHarvest", () => {
  it("取消され一覧から消え、在庫から外れる。仕入の ID は拒み、deletePurchase は収穫を拒む", () =>
    withRollback(async (db) => {
      const c = await seedHarvestCategory(db);
      const { id } = await saveHarvest(USER, harvestForm({ lines: [harvestLine({ specId: c.specId })] }), db);
      const filter = defaultHarvestFilter("2092-01-15");
      expect((await listHarvests(filter, db)).rows.map((r) => r.id)).toContain(id);

      await expect(deletePurchase(USER, { id, version: 1 }, db)).rejects.toThrow(NOT_FOUND_MESSAGE);
      await deleteHarvest(USER, { id, version: 1 }, db);
      expect((await doc(db, id)).voidedAt).not.toBeNull();
      expect((await listHarvests(filter, db)).rows.map((r) => r.id)).not.toContain(id);
      expect(await stock(db, c.specId)).toBeNull();

      const p = await seedCategory(db);
      const partnerId = await seedPartner(db);
      const purchase = await savePurchase(
        USER,
        purchaseForm({ ...p, partnerId, lines: [lineForm({ specId: p.specId })] }),
        db,
      );
      await expect(deleteHarvest(USER, { id: purchase.id, version: 1 }, db)).rejects.toThrow(NOT_FOUND_MESSAGE);
    }));
});
