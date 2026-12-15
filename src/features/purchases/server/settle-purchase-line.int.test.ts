// 責務: 1 明細の確定（清算重量・単価だけ替えて伝票 1 の保存を通す）を実 Postgres で確かめる（ロールバックで後片付け）
import { asc, desc, eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { saveSettlementUnit, settlementVersionSnapshot } from "@/features/settlements";
import type { Db } from "@/platform/db/client";
import {
  purchaseDocuments,
  purchaseDocumentVersions,
  purchaseLines,
  roundingRules,
  settlementUnits,
  settlementUnitVersions,
} from "@/platform/db/schema";
import { CONFLICT_MESSAGE, NOT_FOUND_MESSAGE } from "@/platform/errors";
import {
  lineForm,
  harvestForm,
  harvestLine,
  purchaseForm,
  seedAuxiliaryType,
  seedCategory,
  seedHarvestCategory,
  seedPartner,
  seedSpec,
  USER,
} from "@/testing/purchase-fixtures";
import { seedCash, settlementForm, STANDARD } from "@/testing/settlement-fixtures";
import { withRollback } from "@/testing/with-rollback";

import { VOIDED_MESSAGE } from "../rules/purchase-input";
import { SettleLineInput } from "../rules/supplier-flow";
import { deletePurchase } from "./delete-purchase";
import { saveHarvest } from "./save-harvest";
import { readPurchaseSnapshot, savePurchase } from "./save-purchase";
import { settlePurchaseLine } from "./settle-purchase-line";

const versionCount = async (db: Db, id: string) =>
  (await db.select().from(purchaseDocumentVersions).where(eq(purchaseDocumentVersions.documentId, id))).length;
const linesOf = (db: Db, id: string) =>
  db.select().from(purchaseLines).where(eq(purchaseLines.documentId, id)).orderBy(asc(purchaseLines.lineNo));

/** 付帯 ON の重量清算の区分に、2 明細（どちらも未確定）の仕入 */
async function setup(db: Db) {
  const c = await seedCategory(db, {
    pricingMode: "weight_settlement",
    splitInventoryBySupplier: true,
    allowsAuxiliaryQuantity: true,
  });
  const m = await seedSpec(db, c.categoryId, c.unitId);
  const aux = await seedAuxiliaryType(db, c.categoryId, "コンテナ", "個");
  const partnerId = await seedPartner(db);
  const line = (specId: string, gross: string, memo: string, quantity = "", unitPrice = "0") => ({
    ...lineForm({
      specId,
      pricingMode: "weight_settlement",
      grossQuantity: gross,
      quantity,
      unitPrice,
      unitPriceTaxMode: "inclusive",
      auxiliaries: [{ typeId: aux.id, quantity: "3" }],
    }),
    memo,
    internalMemo: `${memo}-内`,
  });
  const form = (lines: ReturnType<typeof line>[]) =>
    purchaseForm({ categoryId: c.categoryId, partnerId, memo: "見出しメモ", lines });
  const { id } = await savePurchase(USER, form([line(c.specId, "100", "一"), line(m, "50", "二")]), db);
  const [l1, l2] = await linesOf(db, id);
  return { ...c, id, l1, l2, line, form, partnerId };
}

const input = (o: { documentId: string; lineId: string; version?: number; quantity: string; unitPrice?: string }) =>
  SettleLineInput.parse({ version: 1, unitPrice: "200", ...o });

describe("settlePurchaseLine", () => {
  it("その明細の清算重量・単価だけ替わり、ほかの明細・ヘッダ・付帯はそのまま。版が 1 増える", () =>
    withRollback(async (db) => {
      const s = await setup(db);
      const before = await readPurchaseSnapshot(db, s.id);
      const r = await settlePurchaseLine(
        USER,
        input({ documentId: s.id, lineId: s.l1.id, quantity: "98.5", unitPrice: "200.3" }),
        db,
      );
      expect(r).toEqual({ id: s.id, version: 2, overpay: null });

      // 伝票 1 の詳細で同じ値を保存したときの金額
      const twin = await savePurchase(USER, s.form([s.line(s.specId, "100", "一", "98.5", "200.3")]), db);
      const [twinLine] = await linesOf(db, twin.id);

      const after = await readPurchaseSnapshot(db, s.id);
      const { lines: bl, ...bh } = before;
      const { lines: al, ...ah } = after;
      expect(ah).toEqual(bh);
      expect(al[1]).toEqual(bl[1]);
      expect(al[0]).toEqual({ ...bl[0], quantity: "98.5000", unitPrice: "200.3000", lineAmount: twinLine.lineAmount });
      expect(twinLine.lineAmount).not.toBeNull();
      const [d] = await db.select().from(purchaseDocuments).where(eq(purchaseDocuments.id, s.id));
      expect(d.version).toBe(2);
      expect(await versionCount(db, s.id)).toBe(2);
    }));

  it("清算重量を空にすると未確定に戻り、金額も空", () =>
    withRollback(async (db) => {
      const s = await setup(db);
      await settlePurchaseLine(USER, input({ documentId: s.id, lineId: s.l1.id, quantity: "98" }), db);
      await settlePurchaseLine(USER, input({ documentId: s.id, lineId: s.l1.id, version: 2, quantity: "" }), db);
      const [l1] = await linesOf(db, s.id);
      expect(l1).toMatchObject({ quantity: null, lineAmount: null, unitPrice: "200.0000" });
    }));

  it("古い版は conflict で、何も変わらない", () =>
    withRollback(async (db) => {
      const s = await setup(db);
      await settlePurchaseLine(USER, input({ documentId: s.id, lineId: s.l2.id, quantity: "40" }), db);
      const before = await readPurchaseSnapshot(db, s.id);
      await expect(
        settlePurchaseLine(USER, input({ documentId: s.id, lineId: s.l1.id, quantity: "98" }), db),
      ).rejects.toThrow(CONFLICT_MESSAGE);
      expect(await readPurchaseSnapshot(db, s.id)).toEqual(before);
      expect(await versionCount(db, s.id)).toBe(2);
    }));

  it("出金のある支払に入った仕入の清算重量を減らす・空に戻すと、外した超過を返す（WinUI の仕入詳細の保存と同じ知らせ）", () =>
    withRollback(async (db) => {
      await db.insert(roundingRules).values({ target: "payable", method: "floor", effectiveFrom: "2090-01-01" });
      const c = await seedCategory(db, { pricingMode: "weight_settlement", splitInventoryBySupplier: true });
      /** 清算重量 10・単価 100 円（外税 10%）の仕入を支払に入れ、出金 1,100 円 */
      const paid = async () => {
        const partnerId = await seedPartner(db);
        const lines = [
          lineForm({
            specId: c.specId,
            pricingMode: "weight_settlement",
            grossQuantity: "12",
            quantity: "10",
            unitPrice: "100",
            taxCategoryId: STANDARD,
          }),
        ];
        const { id } = await savePurchase(USER, purchaseForm({ categoryId: c.categoryId, partnerId, lines }), db);
        const u = await saveSettlementUnit(
          USER,
          settlementForm({ side: "payable", partnerId, documentIds: [id], issueDate: "2090-01-31" }),
          db,
        );
        await seedCash(db, { side: "payable", partnerId, amount: 1100, entryDate: "2090-02-01", unitId: u.id });
        const [line] = await linesOf(db, id);
        return { partnerId, line: { documentId: id, lineId: line.id } };
      };
      const p1 = await paid();
      const halved = await settlePurchaseLine(USER, input({ ...p1.line, quantity: "5", unitPrice: "100" }), db);
      expect(halved.overpay).toEqual({ side: "payable", partnerId: p1.partnerId, amount: 550, balance: 550 });
      const p2 = await paid();
      const emptied = await settlePurchaseLine(USER, input({ ...p2.line, quantity: "", unitPrice: "100" }), db);
      expect(emptied.overpay).toEqual({ side: "payable", partnerId: p2.partnerId, amount: 1100, balance: 1100 });
    }));

  it("支払に入った未確定の仕入に清算重量を入れると、支払が締め直されて金額が決まる", () =>
    withRollback(async (db) => {
      const s = await setup(db);
      await db.insert(roundingRules).values({ target: "payable", method: "floor", effectiveFrom: "2090-01-01" });
      const { id } = await savePurchase(
        USER,
        purchaseForm({
          categoryId: s.categoryId,
          partnerId: s.partnerId,
          lines: [
            lineForm({
              specId: s.specId,
              pricingMode: "weight_settlement",
              grossQuantity: "50",
              quantity: "",
              unitPrice: "0",
              taxCategoryId: STANDARD,
            }),
          ],
        }),
        db,
      );
      const [line] = await linesOf(db, id);
      const u = await saveSettlementUnit(
        USER,
        settlementForm({ side: "payable", partnerId: s.partnerId, documentIds: [id], issueDate: "2090-01-31" }),
        db,
      );
      const unit = async () => (await db.select().from(settlementUnits).where(eq(settlementUnits.id, u.id)))[0];
      const latest = async () =>
        (
          await db
            .select()
            .from(settlementUnitVersions)
            .where(eq(settlementUnitVersions.unitId, u.id))
            .orderBy(desc(settlementUnitVersions.version))
            .limit(1)
        )[0];
      expect(settlementVersionSnapshot.parse((await latest()).snapshot).amounts.amountUnconfirmed).toBe(true);

      await settlePurchaseLine(USER, input({ documentId: id, lineId: line.id, quantity: "40", unitPrice: "80" }), db);
      expect(await unit()).toMatchObject({ documentsTotal: 3200, version: 2 });
      const v = await latest();
      expect(v.change).toBe("reclosed");
      expect(settlementVersionSnapshot.parse(v.snapshot).amounts.amountUnconfirmed).toBe(false);
    }));

  it("取り消した仕入は伝票 1 と同じ誤りで拒む", () =>
    withRollback(async (db) => {
      const s = await setup(db);
      await deletePurchase(USER, { id: s.id, version: 1 }, db);
      await expect(
        settlePurchaseLine(USER, input({ documentId: s.id, lineId: s.l1.id, version: 2, quantity: "98" }), db),
      ).rejects.toThrow(VOIDED_MESSAGE);
    }));

  it("収穫の伝票は notFound", () =>
    withRollback(async (db) => {
      const c = await seedHarvestCategory(db);
      const { id } = await saveHarvest(USER, harvestForm({ lines: [harvestLine({ specId: c.specId })] }), db);
      const [hl] = await linesOf(db, id);
      await expect(
        settlePurchaseLine(USER, input({ documentId: id, lineId: hl.id, quantity: "98" }), db),
      ).rejects.toThrow(NOT_FOUND_MESSAGE);
    }));

  it("別の伝票の明細 ID・無い伝票は notFound", () =>
    withRollback(async (db) => {
      const s = await setup(db);
      const other = await setup(db);
      await expect(
        settlePurchaseLine(USER, input({ documentId: s.id, lineId: other.l1.id, quantity: "98" }), db),
      ).rejects.toThrow(NOT_FOUND_MESSAGE);
      await expect(
        settlePurchaseLine(USER, input({ documentId: other.l2.id, lineId: s.l1.id, quantity: "98" }), db),
      ).rejects.toThrow(NOT_FOUND_MESSAGE);
    }));
});
