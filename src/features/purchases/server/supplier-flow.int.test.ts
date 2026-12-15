// 責務: 仕入先ごとの流れの読み出し（仕入・販売・合計・選択肢）を実 Postgres で確かめる（ロールバックで後片付け）
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { saveSettlementUnit } from "@/features/settlements";
import type { Db } from "@/platform/db/client";
import {
  items,
  purchaseDocuments,
  purchaseLines,
  roundingRules,
  salesLineAllocations,
  settlementUnits,
  specs,
} from "@/platform/db/schema";
import {
  insertSale,
  lineForm,
  purchaseForm,
  REDUCED,
  seedCategory,
  seedPartner,
  USER,
} from "@/testing/purchase-fixtures";
import { seedCash, settlementForm } from "@/testing/settlement-fixtures";
import { withRollback } from "@/testing/with-rollback";

import { FLOW_ROW_LIMIT } from "../rules/supplier-flow";
import { deletePurchase } from "./delete-purchase";
import { savePurchase } from "./save-purchase";
import { listFlowChoices, readSupplierFlow } from "./supplier-flow";

/** 重量清算・生産者分割 ON・規格を使う区分と、表の規格 L・M を持つ品目 */
async function setup(db: Db) {
  const c = await seedCategory(db, {
    pricingMode: "weight_settlement",
    splitInventoryBySupplier: true,
    usesSpecs: true,
  });
  const [{ itemId }] = await db.select({ itemId: specs.itemId }).from(specs).where(eq(specs.id, c.specId));
  const [l, m] = await db
    .insert(specs)
    .values([
      { itemId, name: "L", sortOrder: 1 },
      { itemId, name: "M", sortOrder: 2 },
    ])
    .returning({ id: specs.id });
  // 同じ区分の別の品目
  const [other] = await db
    .insert(items)
    .values({ categoryId: c.categoryId, name: "別品目T", unitId: c.unitId })
    .returning({ id: items.id });
  const [otherSpec] = await db.insert(specs).values({ itemId: other.id, name: "L" }).returning({ id: specs.id });
  const a = await seedPartner(db, { name: "仕入先A-T" });
  const b = await seedPartner(db, { name: "仕入先B-T" });
  const customer = await seedPartner(db, { name: "得意先T", isSupplier: false, isCustomer: true });
  return { ...c, itemId, specL: l.id, specM: m.id, otherItemId: other.id, otherSpec: otherSpec.id, a, b, customer };
}

const weightLine = (specId: string, gross: string, quantity: string, unitPrice: string) =>
  lineForm({ specId, pricingMode: "weight_settlement", grossQuantity: gross, quantity, unitPrice });

describe("readSupplierFlow", () => {
  it("その仕入先・品目・期間の仕入と販売だけを出し、合計は確定分を分けて足す", () =>
    withRollback(async (db) => {
      const s = await setup(db);
      const save = (partnerId: string, purchaseDate: string, line: ReturnType<typeof lineForm>) =>
        savePurchase(USER, purchaseForm({ categoryId: s.categoryId, partnerId, purchaseDate, lines: [line] }), db);

      const p2 = await save(s.a, "2091-03-10", weightLine(s.specM, "50", "", "0"));
      const p1 = await save(s.a, "2091-03-05", weightLine(s.specL, "100", "98", "200"));
      await save(s.b, "2091-03-06", weightLine(s.specL, "70", "", "0")); // 別の仕入先
      await save(s.a, "2091-04-01", weightLine(s.specL, "70", "", "0")); // 期間外
      await save(s.a, "2091-03-07", weightLine(s.otherSpec, "70", "", "0")); // 別の品目
      const voided = await save(s.a, "2091-03-08", weightLine(s.specL, "70", "", "0"));
      await deletePurchase(USER, { id: voided.id, version: 1 }, db);
      // 収穫（画面の区分が違うので直接足す）
      const [h] = await db
        .insert(purchaseDocuments)
        .values({ kind: "harvest", documentNumber: "H-T-0913", purchaseDate: "2091-03-09", roundingMethod: "floor" })
        .returning({ id: purchaseDocuments.id });
      await db.insert(purchaseLines).values({
        documentId: h.id,
        lineNo: 1,
        specId: s.specL,
        partnerId: s.a,
        grossQuantity: "9",
        quantity: "9",
        unitPrice: "1",
        unitPriceTaxMode: "exclusive",
        taxCategoryId: REDUCED,
        lineAmount: 9,
      });
      // p1 は支払に入っている
      const [u] = await db
        .insert(settlementUnits)
        .values({ side: "payable", unitNumber: "S-T-0913", partnerId: s.a, name: "支払T", issueDate: "2091-03-31" })
        .returning({ id: settlementUnits.id });
      await db.update(purchaseDocuments).set({ settlementUnitId: u.id }).where(eq(purchaseDocuments.id, p1.id));

      const sale = (
        documentNumber: string,
        salesDate: string,
        lines: Parameters<typeof insertSale>[2],
        voided = false,
      ) => insertSale(db, { documentNumber, salesDate, customerId: s.customer, voided }, lines);
      await sale("S-T-0912", "2091-03-12", [
        { specId: s.specM, sourcePartnerId: s.a, quantity: "12.5", unitPrice: "300" },
      ]);
      await sale("S-T-0911", "2091-03-11", [
        { specId: s.specL, sourcePartnerId: s.a, quantity: "30", unitPrice: "250" },
        { specId: s.specL, sourcePartnerId: null, quantity: "5" }, // 仕入先が空
        { specId: s.specL, sourcePartnerId: s.b, quantity: "6" }, // 別の仕入先
        { specId: s.otherSpec, sourcePartnerId: s.a, quantity: "7" }, // 別の品目
      ]);
      await sale("S-T-0913", "2091-03-13", [{ specId: s.specL, sourcePartnerId: s.a, quantity: "8" }], true); // 取消
      await sale("S-T-0914", "2091-04-02", [{ specId: s.specL, sourcePartnerId: s.a, quantity: "9" }]); // 期間外

      const flow = await readSupplierFlow(
        { partnerId: s.a, itemId: s.itemId, from: "2091-03-01", to: "2091-03-31" },
        db,
      );
      expect(flow.purchases).toEqual([
        expect.objectContaining({
          documentId: p1.id,
          version: 1,
          purchaseDate: "2091-03-05",
          number: p1.documentNumber,
          grossQuantity: "100",
          quantity: "98",
          unitPrice: "200",
          lineAmount: 19600,
          paid: true,
        }),
        expect.objectContaining({
          documentId: p2.id,
          number: p2.documentNumber,
          grossQuantity: "50",
          quantity: null,
          unitPrice: "0",
          lineAmount: null,
          paid: false,
        }),
      ]);
      expect(flow.purchases[0].specLabel).toMatch(/：L$/);
      expect(flow.purchaseTotals).toEqual({
        gross: "150",
        settled: "98",
        taxExcluded: 19600,
        taxIncluded: 0,
        unsettledCount: 1,
      });
      expect(flow.sales).toEqual([
        expect.objectContaining({
          salesDate: "2091-03-11",
          number: "S-T-0911",
          customerName: "得意先T",
          quantity: "30",
          unitPrice: "250",
        }),
        expect.objectContaining({ salesDate: "2091-03-12", number: "S-T-0912", quantity: "12.5" }),
      ]);
      expect(flow.sales[1].specLabel).toMatch(/：M$/);
      expect(flow.salesTotal).toBe("42.5");
      expect(flow.truncated).toBe(false);
    }));

  it("行に確定済みと、取り消していない販売の紐づけの kg の合計を出す", () =>
    withRollback(async (db) => {
      const s = await setup(db);
      const p = await savePurchase(
        USER,
        purchaseForm({
          categoryId: s.categoryId,
          partnerId: s.a,
          purchaseDate: "2091-03-05",
          lines: [weightLine(s.specL, "500", "480", "200")],
        }),
        db,
      );
      const [line] = await db
        .select({ id: purchaseLines.id })
        .from(purchaseLines)
        .where(eq(purchaseLines.documentId, p.id));
      const allocate = async (documentNumber: string, quantity: string, voided = false) => {
        const [salesLineId] = await insertSale(
          db,
          { documentNumber, salesDate: "2091-03-06", customerId: s.customer, voided },
          [{ specId: s.specL, sourcePartnerId: null, quantity }],
        );
        await db.insert(salesLineAllocations).values({ salesLineId, purchaseLineId: line.id, quantity, sortOrder: 1 });
      };
      await allocate("S-T-0921", "300");
      await allocate("S-T-0922", "12.5");
      await allocate("S-T-0923", "7", true); // 取消は数えない
      const read = () =>
        readSupplierFlow({ partnerId: s.a, itemId: s.itemId, from: "2091-03-01", to: "2091-03-31" }, db);

      expect((await read()).purchases[0]).toMatchObject({ fixed: false, allocatedQuantity: "312.5" });
      await db.update(purchaseLines).set({ fixedAt: new Date() }).where(eq(purchaseLines.id, line.id));
      expect((await read()).purchases[0]).toMatchObject({ fixed: true, allocatedQuantity: "312.5" });
    }));

  it("行に要精算の確認が要るかを出す: 出金のある支払に入った仕入は true、支払に入っていない仕入・出金も交付も無い支払の仕入は false（仕入詳細の保存と同じ判定）", () =>
    withRollback(async (db) => {
      const s = await setup(db);
      await db.insert(roundingRules).values({ target: "payable", method: "floor", effectiveFrom: "2091-01-01" });
      const save = () =>
        savePurchase(
          USER,
          purchaseForm({
            categoryId: s.categoryId,
            partnerId: s.a,
            purchaseDate: "2091-03-05",
            lines: [weightLine(s.specL, "12", "10", "100")],
          }),
          db,
        );
      const withCash = await save();
      const unpaidUnit = await save();
      const free = await save();
      const u = await saveSettlementUnit(
        USER,
        settlementForm({ side: "payable", partnerId: s.a, documentIds: [withCash.id], issueDate: "2091-03-31" }),
        db,
      );
      await saveSettlementUnit(
        USER,
        settlementForm({ side: "payable", partnerId: s.a, documentIds: [unpaidUnit.id], issueDate: "2091-03-31" }),
        db,
      );
      await seedCash(db, { side: "payable", partnerId: s.a, amount: 500, entryDate: "2091-04-01", unitId: u.id });
      const flow = await readSupplierFlow(
        { partnerId: s.a, itemId: s.itemId, from: "2091-03-01", to: "2091-03-31" },
        db,
      );
      const warning = Object.fromEntries(flow.purchases.map((r) => [r.documentId, r.statusResetWarning]));
      expect(warning).toEqual({ [withCash.id]: true, [unpaidUnit.id]: false, [free.id]: false });
    }));

  it("金額の合計は外税・内税を分けて足す", () =>
    withRollback(async (db) => {
      const s = await setup(db);
      const save = (unitPriceTaxMode: "exclusive" | "inclusive") =>
        savePurchase(
          USER,
          purchaseForm({
            categoryId: s.categoryId,
            partnerId: s.a,
            purchaseDate: "2091-03-05",
            lines: [{ ...weightLine(s.specL, "100", "98", "200"), unitPriceTaxMode }],
          }),
          db,
        );
      await save("exclusive");
      await save("inclusive");
      const flow = await readSupplierFlow(
        { partnerId: s.a, itemId: s.itemId, from: "2091-03-01", to: "2091-03-31" },
        db,
      );
      const amount = (m: string) => flow.purchases.find((r) => r.unitPriceTaxMode === m)!.lineAmount;
      expect(flow.purchaseTotals).toMatchObject({ taxExcluded: amount("exclusive"), taxIncluded: amount("inclusive") });
      expect(flow.purchaseTotals.taxIncluded).toBeGreaterThan(0);
    }));

  it("仕入が上限を超えても上限までを出して truncated", () =>
    withRollback(async (db) => {
      const s = await setup(db);
      await savePurchase(
        USER,
        purchaseForm({
          categoryId: s.categoryId,
          partnerId: s.a,
          purchaseDate: "2091-03-05",
          lines: Array.from({ length: FLOW_ROW_LIMIT + 1 }, () => weightLine(s.specL, "1", "1", "1")),
        }),
        db,
      );
      const flow = await readSupplierFlow(
        { partnerId: s.a, itemId: s.itemId, from: "2091-03-01", to: "2091-03-31" },
        db,
      );
      expect(flow.purchases).toHaveLength(FLOW_ROW_LIMIT);
      expect(flow.truncated).toBe(true);
      expect(flow.purchaseTotals.settled).toBe(String(FLOW_ROW_LIMIT + 1));
    }));

  it("上限を超えたら上限までを出して truncated", () =>
    withRollback(async (db) => {
      const s = await setup(db);
      await insertSale(
        db,
        { documentNumber: "S-T-0915", salesDate: "2091-03-15", customerId: s.customer },
        Array.from({ length: FLOW_ROW_LIMIT + 1 }, () => ({ specId: s.specL, sourcePartnerId: s.a, quantity: "1" })),
      );
      const flow = await readSupplierFlow(
        { partnerId: s.a, itemId: s.itemId, from: "2091-03-01", to: "2091-03-31" },
        db,
      );
      expect(flow.sales).toHaveLength(FLOW_ROW_LIMIT);
      expect(flow.truncated).toBe(true);
      expect(flow.salesTotal).toBe(String(FLOW_ROW_LIMIT + 1));
    }));
});

describe("listFlowChoices", () => {
  it("仕入先は対象の区分の仕入で使ったもの、品目は対象の区分のもの", () =>
    withRollback(async (db) => {
      const s = await setup(db);
      const plain = await seedCategory(db, { pricingMode: "weight_settlement" }); // 生産者分割 OFF
      const c = await seedPartner(db, { name: "仕入先C-T" });
      await savePurchase(
        USER,
        purchaseForm({ categoryId: s.categoryId, partnerId: s.a, lines: [weightLine(s.specL, "10", "", "0")] }),
        db,
      );
      await savePurchase(
        USER,
        purchaseForm({ categoryId: plain.categoryId, partnerId: c, lines: [weightLine(plain.specId, "10", "", "0")] }),
        db,
      );
      const { partners, items: choices } = await listFlowChoices(db);
      expect(partners.map((p) => p.id)).toContain(s.a);
      expect(partners.map((p) => p.id)).not.toContain(s.b);
      expect(partners.map((p) => p.id)).not.toContain(c);
      const ids = choices.map((i) => i.id);
      expect(ids).toEqual(expect.arrayContaining([s.itemId, s.otherItemId]));
      const [{ plainItem }] = await db
        .select({ plainItem: specs.itemId })
        .from(specs)
        .where(eq(specs.id, plain.specId));
      expect(ids).not.toContain(plainItem);
    }));
});
