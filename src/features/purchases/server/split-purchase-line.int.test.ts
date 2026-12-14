// 責務: 仕入明細の振り分け（元を減らし、確定した明細を後ろに足して伝票 1 の保存を通す）を実 Postgres で確かめる（ロールバックで後片付け）
import { asc, eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import type { Db } from "@/platform/db/client";
import {
  inventoryBalanceAuxiliaries,
  inventoryBalances,
  purchaseDocumentVersions,
  purchaseLineAuxiliaries,
  purchaseLines,
  salesDocuments,
  salesDocumentVersions,
  salesLineAllocations,
  salesLineAuxiliaries,
  salesLines,
  roundingRules,
  settlementUnits,
  settlementUnitVersions,
} from "@/platform/db/schema";
import { saveSettlementUnit } from "@/features/settlements";
import { BusinessError, CONFLICT_MESSAGE } from "@/platform/errors";
import {
  insertSale,
  lineForm,
  purchaseForm,
  seedAuxiliaryType,
  seedCategory,
  seedPartner,
  USER,
} from "@/testing/purchase-fixtures";
import { settlementForm } from "@/testing/settlement-fixtures";
import { withRollback } from "@/testing/with-rollback";

import { SPLIT_AUXILIARY_MESSAGE, SPLIT_GROSS_MESSAGE, SPLIT_PAID_MESSAGE, SplitLineInput } from "../rules/line-split";
import { savePurchase } from "./save-purchase";
import { settlePurchaseLine } from "./settle-purchase-line";
import { SettleLineInput } from "../rules/supplier-flow";
import { splitPurchaseLine } from "./split-purchase-line";

const versionCount = async (db: Db, id: string) =>
  (await db.select().from(purchaseDocumentVersions).where(eq(purchaseDocumentVersions.documentId, id))).length;
const linesOf = (db: Db, id: string) =>
  db.select().from(purchaseLines).where(eq(purchaseLines.documentId, id)).orderBy(asc(purchaseLines.lineNo));

/** 付帯 ON の重量清算の区分に、総重量 1000 の未確定の明細 1 つ */
async function setup(db: Db) {
  const c = await seedCategory(db, {
    pricingMode: "weight_settlement",
    splitInventoryBySupplier: true,
    allowsAuxiliaryQuantity: true,
  });
  const aux = await seedAuxiliaryType(db, c.categoryId, "コンテナ", "個");
  const partnerId = await seedPartner(db);
  const line = lineForm({
    specId: c.specId,
    pricingMode: "weight_settlement",
    grossQuantity: "1000",
    quantity: "",
    unitPrice: "100",
    auxiliaries: [{ typeId: aux.id, quantity: "3" }],
  });
  const { id } = await savePurchase(USER, purchaseForm({ categoryId: c.categoryId, partnerId, lines: [line] }), db);
  const [l1] = await linesOf(db, id);
  return { id, l1, partnerId };
}

const input = (o: {
  documentId: string;
  lineId: string;
  version?: number;
  grossQuantity?: string;
  auxiliaries?: { auxiliaryQuantityTypeId: string; quantity: string }[];
  moveAllocationIds?: string[];
}) =>
  SplitLineInput.parse({
    version: 1,
    grossQuantity: "400",
    quantity: "390",
    unitPrice: "120",
    ...o,
  });

/** 3 明細（真ん中を振り分ける。最後は総重量が負） */
async function setupThree(db: Db) {
  const c = await seedCategory(db, {
    pricingMode: "weight_settlement",
    splitInventoryBySupplier: true,
  });
  const partnerId = await seedPartner(db);
  const line = (gross: string) =>
    lineForm({
      specId: c.specId,
      pricingMode: "weight_settlement",
      grossQuantity: gross,
      quantity: "",
      unitPrice: "100",
    });
  const { id } = await savePurchase(
    USER,
    purchaseForm({
      categoryId: c.categoryId,
      partnerId,
      lines: [line("10"), line("1000"), line("-5")],
    }),
    db,
  );
  return { id, lines: await linesOf(db, id) };
}

describe("splitPurchaseLine", () => {
  it("新しい明細は元のすぐ後ろ（最後ではない）。総重量の合計は同じ", () =>
    withRollback(async (db) => {
      const s = await setupThree(db);
      await splitPurchaseLine(USER, input({ documentId: s.id, lineId: s.lines[1].id, grossQuantity: "400" }), db);
      const after = await linesOf(db, s.id);
      expect(after.map((l) => [l.grossQuantity, l.quantity])).toEqual([
        ["10.0000", null],
        ["600.0000", null],
        ["400.0000", "390.0000"],
        ["-5.0000", null],
      ]);
      expect(after[1].id).toBe(s.lines[1].id);
      const sum = (ls: typeof after) => ls.reduce((a, l) => a + Number(l.grossQuantity), 0);
      expect(sum(after)).toBe(sum(s.lines));
    }));

  it("総重量が負の明細は入力の誤りで、保存しない", () =>
    withRollback(async (db) => {
      const s = await setupThree(db);
      const e = await splitPurchaseLine(
        USER,
        input({ documentId: s.id, lineId: s.lines[2].id, grossQuantity: "1" }),
        db,
      ).catch((x) => x);
      expect(e).toBeInstanceOf(BusinessError);
      expect(e.code).toBe("invalid_input");
      expect(await versionCount(db, s.id)).toBe(1);
    }));

  it("1000 から 400 を振り分けると、元が 600 で未確定、すぐ後ろに 400 の確定した明細が増える", () =>
    withRollback(async (db) => {
      const s = await setup(db);
      expect(await splitPurchaseLine(USER, input({ documentId: s.id, lineId: s.l1.id }), db)).toEqual({
        id: s.id,
        version: 2,
      });
      const [a, b] = await linesOf(db, s.id);
      expect(a).toMatchObject({ id: s.l1.id, grossQuantity: "600.0000", quantity: null });
      expect(b).toMatchObject({
        specId: s.l1.specId,
        grossQuantity: "400.0000",
        quantity: "390.0000",
        unitPrice: "120.0000",
        unitPriceTaxMode: s.l1.unitPriceTaxMode,
        taxCategoryId: s.l1.taxCategoryId,
        memo: null,
      });
      expect(b.lineAmount).not.toBeNull();
      expect(await versionCount(db, s.id)).toBe(2);
    }));

  it("付帯数量は元の明細に残る", () =>
    withRollback(async (db) => {
      const s = await setup(db);
      await splitPurchaseLine(USER, input({ documentId: s.id, lineId: s.l1.id }), db);
      const [a, b] = await linesOf(db, s.id);
      const auxOf = (lineId: string) =>
        db.select().from(purchaseLineAuxiliaries).where(eq(purchaseLineAuxiliaries.lineId, lineId));
      expect((await auxOf(a.id)).map((x) => x.quantity)).toEqual(["3.0000"]);
      expect(await auxOf(b.id)).toEqual([]);
    }));

  it("古い版は conflict", () =>
    withRollback(async (db) => {
      const s = await setup(db);
      await expect(
        splitPurchaseLine(USER, input({ documentId: s.id, lineId: s.l1.id, version: 2 }), db),
      ).rejects.toThrow(CONFLICT_MESSAGE);
    }));

  it("確定済みの明細は入力の誤りで、保存しない", () =>
    withRollback(async (db) => {
      const s = await setup(db);
      await settlePurchaseLine(
        USER,
        SettleLineInput.parse({ documentId: s.id, version: 1, lineId: s.l1.id, quantity: "990", unitPrice: "100" }),
        db,
      );
      const e = await splitPurchaseLine(USER, input({ documentId: s.id, lineId: s.l1.id, version: 2 }), db).catch(
        (x) => x,
      );
      expect(e).toBeInstanceOf(BusinessError);
      expect(e.code).toBe("invalid_input");
      expect(await versionCount(db, s.id)).toBe(2);
    }));

  it("総重量が元と等しいと grossQuantity の欄に誤り", () =>
    withRollback(async (db) => {
      const s = await setup(db);
      const e = await splitPurchaseLine(
        USER,
        input({ documentId: s.id, lineId: s.l1.id, grossQuantity: "1000" }),
        db,
      ).catch((x) => x);
      expect(e.fieldErrors).toEqual({ grossQuantity: [SPLIT_GROSS_MESSAGE] });
    }));

  it("支払に入った仕入は振り分けを拒み、仕入も支払も変わらない", () =>
    withRollback(async (db) => {
      const s = await setup(db);
      await db.insert(roundingRules).values({ target: "payable", method: "floor", effectiveFrom: "2090-01-01" });
      const u = await saveSettlementUnit(
        USER,
        settlementForm({ side: "payable", partnerId: s.partnerId, documentIds: [s.id], issueDate: "2090-01-31" }),
        db,
      );
      const unit = async () => (await db.select().from(settlementUnits).where(eq(settlementUnits.id, u.id)))[0];
      const before = await unit();
      await expect(splitPurchaseLine(USER, input({ documentId: s.id, lineId: s.l1.id }), db)).rejects.toThrow(
        SPLIT_PAID_MESSAGE,
      );
      expect(await linesOf(db, s.id)).toHaveLength(1);
      expect(await versionCount(db, s.id)).toBe(1);
      expect(await unit()).toEqual(before);
      expect(
        await db.select().from(settlementUnitVersions).where(eq(settlementUnitVersions.unitId, u.id)),
      ).toHaveLength(1);
    }));
});

/** 付帯 10 箱・総重量 1000 の明細に、販売 2 件が紐づく（1 件目は付帯 2 箱つき） */
async function setupLinked(db: Db) {
  const c = await seedCategory(db, {
    pricingMode: "weight_settlement",
    splitInventoryBySupplier: true,
    allowsAuxiliaryQuantity: true,
  });
  const box = await seedAuxiliaryType(db, c.categoryId, "箱", "箱");
  const partnerId = await seedPartner(db);
  const customerId = await seedPartner(db, { isSupplier: false, isCustomer: true });
  const line = lineForm({
    specId: c.specId,
    pricingMode: "weight_settlement",
    grossQuantity: "1000",
    quantity: "",
    unitPrice: "100",
    auxiliaries: [{ typeId: box.id, quantity: "10" }],
  });
  const { id } = await savePurchase(USER, purchaseForm({ categoryId: c.categoryId, partnerId, lines: [line] }), db);
  const [l1] = await linesOf(db, id);
  const sale = async (documentNumber: string, quantity: string) => {
    const [salesLineId] = await insertSale(db, { documentNumber, salesDate: "2090-01-20", customerId }, [
      { specId: c.specId, sourcePartnerId: partnerId, quantity },
    ]);
    const [a] = await db
      .insert(salesLineAllocations)
      .values({ salesLineId, purchaseLineId: l1.id, quantity, sortOrder: 0 })
      .returning({ id: salesLineAllocations.id });
    const [{ documentId }] = await db
      .select({ documentId: salesLines.documentId })
      .from(salesLines)
      .where(eq(salesLines.id, salesLineId));
    return { allocationId: a.id, salesLineId, documentId };
  };
  const s1 = await sale("S-T-1", "100");
  const s2 = await sale("S-T-2", "50");
  await db
    .insert(salesLineAuxiliaries)
    .values({ lineId: s1.salesLineId, auxiliaryQuantityTypeId: box.id, name: "箱", unitName: "箱", quantity: "2" });
  return { id, l1, box: box.id, partnerId, customerId, specId: c.specId, s1, s2 };
}

/** 規格の在庫と付帯の残の合計（仕入先をまたいで足す） */
async function stock(db: Db, specId: string) {
  const sum = (rows: { quantity: string }[]) => rows.reduce((a, r) => a + Number(r.quantity), 0);
  return {
    quantity: sum(await db.select().from(inventoryBalances).where(eq(inventoryBalances.specId, specId))),
    auxiliary: sum(
      await db.select().from(inventoryBalanceAuxiliaries).where(eq(inventoryBalanceAuxiliaries.specId, specId)),
    ),
  };
}

const auxOf = async (db: Db, lineId: string) =>
  (await db.select().from(purchaseLineAuxiliaries).where(eq(purchaseLineAuxiliaries.lineId, lineId))).map(
    (a) => a.quantity,
  );
const allocationsOf = async (db: Db, purchaseLineId: string) =>
  (
    await db
      .select({ id: salesLineAllocations.id })
      .from(salesLineAllocations)
      .where(eq(salesLineAllocations.purchaseLineId, purchaseLineId))
  ).map((a) => a.id);

describe("splitPurchaseLine（付帯数量と紐づけ。設計 2026-12-11 §4.5）", () => {
  it("付帯 10 箱のうち 4 箱を分けると元 6・新 4。在庫の付帯の合計は変わらない", () =>
    withRollback(async (db) => {
      const s = await setupLinked(db);
      const before = await stock(db, s.specId);
      await splitPurchaseLine(
        USER,
        input({ documentId: s.id, lineId: s.l1.id, auxiliaries: [{ auxiliaryQuantityTypeId: s.box, quantity: "4" }] }),
        db,
      );
      const [a, b] = await linesOf(db, s.id);
      expect(await auxOf(db, a.id)).toEqual(["6.0000"]);
      expect(await auxOf(db, b.id)).toEqual(["4.0000"]);
      expect(b.fixedAt).toBeNull();
      expect(await stock(db, s.specId)).toEqual(before);
    }));

  it("元より多い付帯数量は欄に誤りで、保存しない", () =>
    withRollback(async (db) => {
      const s = await setupLinked(db);
      const e = await splitPurchaseLine(
        USER,
        input({ documentId: s.id, lineId: s.l1.id, auxiliaries: [{ auxiliaryQuantityTypeId: s.box, quantity: "11" }] }),
        db,
      ).catch((x) => x);
      expect(e.fieldErrors).toEqual({ [`auxiliaries.${s.box}`]: [SPLIT_AUXILIARY_MESSAGE] });
      expect(await linesOf(db, s.id)).toHaveLength(1);
    }));

  it("紐づけ 2 つのうち 1 つを移すと新しい明細に付き、その販売の版が 1 つ増える。在庫の合計は変わらない", () =>
    withRollback(async (db) => {
      const s = await setupLinked(db);
      const before = await stock(db, s.specId);
      await splitPurchaseLine(
        USER,
        input({ documentId: s.id, lineId: s.l1.id, moveAllocationIds: [s.s1.allocationId] }),
        db,
      );
      const [a, b] = await linesOf(db, s.id);
      expect(await allocationsOf(db, a.id)).toEqual([s.s2.allocationId]);
      expect(await allocationsOf(db, b.id)).toEqual([s.s1.allocationId]);
      const [doc] = await db.select().from(salesDocuments).where(eq(salesDocuments.id, s.s1.documentId));
      expect(doc.version).toBe(2);
      const versions = await db
        .select()
        .from(salesDocumentVersions)
        .where(eq(salesDocumentVersions.documentId, s.s1.documentId));
      expect(versions.map((v) => [v.version, v.change])).toEqual([[2, "updated"]]);
      expect(
        await db.select().from(salesDocumentVersions).where(eq(salesDocumentVersions.documentId, s.s2.documentId)),
      ).toEqual([]);
      expect(await stock(db, s.specId)).toEqual(before);
    }));

  it("請求に入っている販売の紐づけも移せる", () =>
    withRollback(async (db) => {
      const s = await setupLinked(db);
      const [u] = await db
        .insert(settlementUnits)
        .values({
          side: "receivable",
          unitNumber: "S-T-0922",
          partnerId: s.customerId,
          name: "請求T",
          issueDate: "2090-01-31",
          transferDueDate: "2090-02-28",
        })
        .returning({ id: settlementUnits.id });
      await db.update(salesDocuments).set({ settlementUnitId: u.id }).where(eq(salesDocuments.id, s.s1.documentId));
      await splitPurchaseLine(
        USER,
        input({ documentId: s.id, lineId: s.l1.id, moveAllocationIds: [s.s1.allocationId] }),
        db,
      );
      const [, b] = await linesOf(db, s.id);
      expect(await allocationsOf(db, b.id)).toEqual([s.s1.allocationId]);
      // 金額は変わらないので請求は締め直さない
      expect((await db.select().from(settlementUnits).where(eq(settlementUnits.id, u.id)))[0].version).toBe(1);
    }));

  it("別の明細の紐づけは移せない（画面が古い）", () =>
    withRollback(async (db) => {
      const s = await setupLinked(db);
      await db.delete(salesLineAllocations).where(eq(salesLineAllocations.id, s.s1.allocationId));
      await expect(
        splitPurchaseLine(
          USER,
          input({ documentId: s.id, lineId: s.l1.id, moveAllocationIds: [s.s1.allocationId] }),
          db,
        ),
      ).rejects.toThrow(CONFLICT_MESSAGE);
      expect(await linesOf(db, s.id)).toHaveLength(1);
    }));
});
