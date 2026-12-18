// 責務: 締め直し（closeSettlementUnit）の結合テスト（設計 §6.7・清算 3 §4.4）。期待の版なしの締め直し・状態の列・端数処理の世代の凍結・入出金のある締め直し。日付は 2093 年（入出金は 2098 年）
import { asc, eq } from "drizzle-orm";
import { describe, expect, test } from "vitest";

import { deletePurchase, savePurchase } from "@/features/purchases";
import { saveSales } from "@/features/sales";
import type { Db } from "@/platform/db/client";
import {
  carryovers,
  cashAllocations,
  cashEntries,
  items,
  purchaseDocuments,
  purchaseLines,
  roundingRules,
  salesDocuments,
  salesLines,
  settlementUnitVersions,
  settlementUnits,
  specs,
} from "@/platform/db/schema";
import { runInTransaction } from "@/platform/tx/run-in-transaction";
import { insertSale, lineForm, purchaseForm, seedCategory, seedPartner, USER } from "@/testing/purchase-fixtures";
import { salesForm, salesLine, seedPurchaseLine, setupSales } from "@/testing/sales-fixtures";
import { seedCash, seedPurchase, settlementForm } from "@/testing/settlement-fixtures";
import { withRollback } from "@/testing/with-rollback";

import { settlementVersionSnapshot } from "../rules/version-snapshot";
import { readPartnerBalance, writeSettlementState } from "./cash-state";
import { closeSettlementUnit, readSourceDocuments } from "./close-settlement-unit";
import { saveSettlementUnit } from "./save-settlement-unit";
import { lockSettlementScope } from "./settlement-scope";
import { setDeliveryStatus } from "./set-delivery-status";

const unitRow = async (db: Db, id: string) =>
  (await db.select().from(settlementUnits).where(eq(settlementUnits.id, id)))[0];
const versions = (db: Db, id: string) =>
  db
    .select()
    .from(settlementUnitVersions)
    .where(eq(settlementUnitVersions.unitId, id))
    .orderBy(asc(settlementUnitVersions.version));

async function setup(db: Db) {
  await db.insert(roundingRules).values({ target: "payable", method: "floor", effectiveFrom: "2093-01-01" });
  const c = await seedCategory(db);
  const partnerId = await seedPartner(db);
  return { c, partnerId };
}

describe("closeSettlementUnit", () => {
  test("期待の版なしで呼ぶと version が 1 上がり版（reclosed）。交付済なら金額が変わらなくても再交付必要", async () => {
    await withRollback(async (db) => {
      const s = await setup(db);
      const p = await seedPurchase(db, s.c, { partnerId: s.partnerId });
      const r = await saveSettlementUnit(
        USER,
        settlementForm({ side: "payable", partnerId: s.partnerId, documentIds: [p.id] }),
        db,
      );
      await setDeliveryStatus(USER, { id: r.id, version: 1, to: "delivered" }, db);
      const before = await unitRow(db, r.id);
      expect(await runInTransaction(db, USER, (tx) => closeSettlementUnit(tx, r.id, "reclosed"))).toEqual({
        version: 3,
        overpay: null,
      });
      const after = await unitRow(db, r.id);
      expect(after).toMatchObject({ version: 3, deliveryStatus: "needs_redelivery", clearingAmount: 1100 });
      expect(after.clearingAmount).toBe(before.clearingAmount);
      const v = await versions(db, r.id);
      expect(v.map((x) => x.change)).toEqual(["created", "updated", "reclosed"]);
      expect(settlementVersionSnapshot.parse(v[2].snapshot).header.deliveryStatus).toBe("needs_redelivery");
    });
  });

  test("状態の列: 取引の無い支払は決済済み・一度は決済済み。仕入を足して保存すると要精算", async () => {
    await withRollback(async (db) => {
      const s = await setup(db);
      const r = await saveSettlementUnit(USER, settlementForm({ side: "payable", partnerId: s.partnerId }), db);
      expect(await unitRow(db, r.id)).toMatchObject({
        cashProgress: "paid",
        hasBeenFullySettled: true,
        needsSettlement: false,
      });
      const p = await seedPurchase(db, s.c, { partnerId: s.partnerId });
      await saveSettlementUnit(
        USER,
        settlementForm({ side: "payable", partnerId: s.partnerId, documentIds: [p.id], id: r.id, version: 1 }),
        db,
      );
      expect(await unitRow(db, r.id)).toMatchObject({
        cashProgress: "unpaid",
        hasBeenFullySettled: true,
        needsSettlement: true,
        difference: 1100,
      });
    });
  });

  test("端数処理の世代を足しても、締め直すまで税額と最新の版の税は変わらない。締め直すと変わる", async () => {
    await withRollback(async (db) => {
      const s = await setup(db);
      // 7 × 143 = 1001 → 税 100.1（切り捨て 100・切り上げ 101）
      const p = await seedPurchase(db, s.c, { partnerId: s.partnerId, quantity: "7", unitPrice: "143" });
      const r = await saveSettlementUnit(
        USER,
        settlementForm({ side: "payable", partnerId: s.partnerId, documentIds: [p.id] }),
        db,
      );
      await db.insert(roundingRules).values({ target: "payable", method: "ceiling", effectiveFrom: "2093-01-15" });
      const taxOfLatest = async () =>
        settlementVersionSnapshot.parse((await versions(db, r.id)).at(-1)!.snapshot).taxBuckets[0].taxAmount;
      expect((await unitRow(db, r.id)).taxTotal).toBe(100);
      expect(await taxOfLatest()).toBe(100);
      await runInTransaction(db, USER, (tx) => closeSettlementUnit(tx, r.id, "reclosed"));
      expect((await unitRow(db, r.id)).taxTotal).toBe(101);
      expect(await taxOfLatest()).toBe(101);
    });
  });

  test("伝票を消して締め直すと列の印刷調整も外れた伝票の分を落とす。交付済にして何も変えずに保存しても交付済のまま", async () => {
    await withRollback(async (db) => {
      const s = await setup(db);
      const p = await seedPurchase(db, s.c, { partnerId: s.partnerId });
      const q = await seedPurchase(db, s.c, { partnerId: s.partnerId });
      const r = await saveSettlementUnit(
        USER,
        settlementForm({ side: "payable", partnerId: s.partnerId, documentIds: [p.id, q.id] }),
        db,
      );
      const [line] = await db
        .select({ id: purchaseLines.id })
        .from(purchaseLines)
        .where(eq(purchaseLines.documentId, p.id));
      await db
        .update(settlementUnits)
        .set({ printLayout: { mergeGroups: [], lineSpecs: [{ documentId: p.id, lineId: line.id, showSpec: true }] } })
        .where(eq(settlementUnits.id, r.id));
      await deletePurchase(USER, { id: p.id, version: 1 }, db);
      expect((await unitRow(db, r.id)).printLayout).toEqual({ mergeGroups: [], lineSpecs: [] });
      await setDeliveryStatus(USER, { id: r.id, version: 2, to: "delivered" }, db);
      await saveSettlementUnit(
        USER,
        settlementForm({ side: "payable", partnerId: s.partnerId, documentIds: [q.id], id: r.id, version: 3 }),
        db,
      );
      expect(await unitRow(db, r.id)).toMatchObject({ version: 4, deliveryStatus: "delivered" });
    });
  });

  test("印刷調整にマージのある請求を締めると、最新の版の行はマージの 1 行で、メンバーの行は無い（印刷 A §4.3）", async () => {
    await withRollback(async (db) => {
      const s = await setup(db);
      const customerId = await seedPartner(db, { isSupplier: false, isCustomer: true });
      const displayPartnerId = await seedPartner(db, { name: "表示仕入先T" });
      const [displayItem] = await db
        .insert(items)
        .values({ categoryId: s.c.categoryId, name: "表示品目T", unitId: s.c.unitId })
        .returning({ id: items.id });
      const number = `S-${crypto.randomUUID().slice(0, 8)}`;
      const lineIds = await insertSale(db, { documentNumber: number, salesDate: "2093-01-10", customerId }, [
        { specId: s.c.specId, sourcePartnerId: null, quantity: "10", unitPrice: "150" },
        { specId: s.c.specId, sourcePartnerId: null, quantity: "5", unitPrice: "200" },
      ]);
      const [sale] = await db
        .select({ id: salesLines.documentId })
        .from(salesLines)
        .where(eq(salesLines.id, lineIds[0]));
      const r = await saveSettlementUnit(
        USER,
        settlementForm({ side: "receivable", partnerId: customerId, documentIds: [sale.id] }),
        db,
      );
      await db
        .update(settlementUnits)
        .set({
          printLayout: {
            mergeGroups: [
              {
                id: crypto.randomUUID(),
                sortOrder: 0,
                displayDate: null,
                displayItemId: displayItem.id,
                displayPartnerId,
                memo: "まとめ",
                showSpec: false,
                members: lineIds.map((lineId) => ({
                  documentId: sale.id,
                  lineId,
                  specId: s.c.specId,
                  sourcePartnerId: null,
                })),
              },
            ],
            lineSpecs: [],
          },
        })
        .where(eq(settlementUnits.id, r.id));
      await runInTransaction(db, USER, (tx) => closeSettlementUnit(tx, r.id, "reclosed"));
      const lines = settlementVersionSnapshot.parse((await versions(db, r.id)).at(-1)!.snapshot).lines!;
      expect(lines).toHaveLength(1);
      expect(lines[0]).toMatchObject({
        kind: "merge",
        documentNumber: null,
        date: "2093-01-10",
        name: "表示品目T",
        supplierName: "表示仕入先T",
        quantity: "15.0000",
        unitPrice: "167.0000",
        amountExcludingTax: 2500,
        memo: "まとめ",
      });
    });
  });

  test("readSourceDocuments は明細の品目・規格・仕入先の id を返す（請求は販売の仕入先、支払は仕入の取引先）", async () => {
    await withRollback(async (db) => {
      const s = await setup(db);
      const [{ itemId }] = await db.select({ itemId: specs.itemId }).from(specs).where(eq(specs.id, s.c.specId));
      const customerId = await seedPartner(db, { isSupplier: false, isCustomer: true });
      const [lineId] = await insertSale(
        db,
        { documentNumber: `S-${crypto.randomUUID().slice(0, 8)}`, salesDate: "2093-01-10", customerId },
        [{ specId: s.c.specId, sourcePartnerId: s.partnerId, quantity: "1" }],
      );
      const [sale] = await db.select({ id: salesLines.documentId }).from(salesLines).where(eq(salesLines.id, lineId));
      const [sold] = await readSourceDocuments(db, "receivable", eq(salesDocuments.id, sale.id));
      expect(sold.lines[0]).toMatchObject({ lineId, itemId, specId: s.c.specId, sourcePartnerId: s.partnerId });

      const p = await seedPurchase(db, s.c, { partnerId: s.partnerId });
      const [bought] = await readSourceDocuments(db, "payable", eq(purchaseDocuments.id, p.id));
      expect(bought.lines[0]).toMatchObject({ itemId, specId: s.c.specId, sourcePartnerId: s.partnerId });
    });
  });

  test("壊れた印刷調整は空として扱い、締め直しを止めない", async () => {
    await withRollback(async (db) => {
      const s = await setup(db);
      const p = await seedPurchase(db, s.c, { partnerId: s.partnerId });
      const r = await saveSettlementUnit(
        USER,
        settlementForm({ side: "payable", partnerId: s.partnerId, documentIds: [p.id] }),
        db,
      );
      await db
        .update(settlementUnits)
        .set({ printLayout: { mergeGroups: "broken" } })
        .where(eq(settlementUnits.id, r.id));
      await runInTransaction(db, USER, (tx) => closeSettlementUnit(tx, r.id, "reclosed"));
      const v = await versions(db, r.id);
      expect(settlementVersionSnapshot.parse(v[1].snapshot).printLayout).toEqual({ mergeGroups: [], lineSpecs: [] });
      await saveSettlementUnit(
        USER,
        settlementForm({ side: "payable", partnerId: s.partnerId, documentIds: [p.id], id: r.id, version: 2 }),
        db,
      );
      expect((await unitRow(db, r.id)).printLayout).toEqual({ mergeGroups: [], lineSpecs: [] });
    });
  });
});

describe("入出金のある請求／支払の締め直し（設計 §4.4）", () => {
  const write = (db: Db, id: string) =>
    runInTransaction(db, USER, async (tx) =>
      writeSettlementState(tx, await lockSettlementScope(tx, [id], { component: false }), id),
    );

  /** 内税 5,000 の販売 1 件を請求に入れて交付済にし、入金 7,000 のうち 5,000 を充当（決済済み）。請求の版は 2 */
  async function paidInvoice(db: Db) {
    const s = await setupSales(db);
    const p = await seedPurchaseLine(db, s, { gross: "1000", date: "2098-01-10" });
    const line = (q: string) =>
      salesLine({
        categoryId: s.categoryId,
        specId: s.specId,
        quantity: q,
        unitPriceTaxMode: "inclusive",
        allocations: [{ purchaseLineId: p.purchaseLineId, quantity: q }],
      });
    const sale = await saveSales(
      USER,
      salesForm({ customerId: s.customerId, salesDate: "2098-01-20", lines: [line("50")] }),
      db,
    );
    const u = await saveSettlementUnit(
      USER,
      settlementForm({ side: "receivable", partnerId: s.customerId, documentIds: [sale.id], issueDate: "2098-01-31" }),
      db,
    );
    await setDeliveryStatus(USER, { id: u.id, version: 1, to: "delivered" }, db);
    const cash = await seedCash(db, {
      side: "receivable",
      partnerId: s.customerId,
      amount: 7000,
      entryDate: "2098-02-01",
      unitId: u.id,
      allocated: 5000,
    });
    await write(db, u.id);
    expect(await unitRow(db, u.id)).toMatchObject({
      targetAmount: 5000,
      cashProgress: "paid",
      hasBeenFullySettled: true,
    });
    const edit = (q: string) =>
      saveSales(
        USER,
        salesForm({ customerId: s.customerId, id: sale.id, version: 1, salesDate: "2098-01-20", lines: [line(q)] }),
        db,
      );
    return { ...s, unitId: u.id, entryId: cash.entryId, edit };
  }

  test("S1・S2・S4: 減額すると止まらずに締め直し、超過を外して未充当に。入金の行の金額は変えない。交付済は再交付必要", async () => {
    await withRollback(async (db) => {
      const x = await paidInvoice(db);
      await x.edit("40");
      expect(await unitRow(db, x.unitId)).toMatchObject({
        targetAmount: 4000,
        allocatedTotal: 4000,
        difference: 0,
        cashProgress: "paid",
        needsSettlement: false,
        deliveryStatus: "needs_redelivery",
      });
      expect((await versions(db, x.unitId)).filter((v) => v.change === "reclosed")).toHaveLength(1);
      expect(await readPartnerBalance(db, x.customerId, "receivable")).toBe(3000);
      expect(await db.select().from(cashEntries).where(eq(cashEntries.partnerId, x.customerId))).toEqual([
        expect.objectContaining({ id: x.entryId, amount: 7000, cancelled: false }),
      ]);
    });
  });

  test("closeSettlementUnit は外した額を返す。繰越のある請求も止まらず、対象額に繰越が入る", async () => {
    await withRollback(async (db) => {
      const x = await paidInvoice(db);
      await db.update(cashAllocations).set({ cancelled: true }).where(eq(cashAllocations.settlementUnitId, x.unitId));
      await seedCash(db, {
        side: "receivable",
        partnerId: x.customerId,
        amount: 6000,
        entryDate: "2098-02-02",
        unitId: x.unitId,
      });
      expect(await runInTransaction(db, USER, (tx) => closeSettlementUnit(tx, x.unitId, "reclosed"))).toEqual({
        version: 3,
        // 最初の入金 7,000 は充当を外したので全部未充当。6,000 のうち 1,000 が超過
        overpay: { side: "receivable", partnerId: x.customerId, amount: 1000, balance: 7000 + 1000 },
      });

      const other = await saveSettlementUnit(
        USER,
        settlementForm({ side: "receivable", partnerId: x.customerId, issueDate: "2098-01-31" }),
        db,
      );
      await db.insert(carryovers).values({
        partnerId: x.customerId,
        side: "receivable",
        fromUnitId: other.id,
        toUnitId: x.unitId,
        amount: 100,
        carryoverDate: "2098-02-10",
      });
      await x.edit("40");
      expect(await unitRow(db, x.unitId)).toMatchObject({
        carryoverAmount: 100,
        targetAmount: 4100,
        allocatedTotal: 4100,
      });
    });
  });

  test("BalTests:749: 出金のある交付済の支払の仕入を清算重量未確定に戻すと、未交付・充当は全部取消・旗 false・清算額 0・未充当出金", async () => {
    await withRollback(async (db) => {
      await db.insert(roundingRules).values({ target: "payable", method: "floor", effectiveFrom: "2098-01-01" });
      const c = await seedCategory(db, { pricingMode: "weight_settlement" });
      const partnerId = await seedPartner(db);
      const line = (quantity: string) =>
        lineForm({
          specId: c.specId,
          pricingMode: "weight_settlement",
          quantity,
          grossQuantity: "40",
          unitPrice: "100",
          unitPriceTaxMode: "inclusive",
        });
      const form = (quantity: string, version: number | null = null, id: string | null = null) =>
        purchaseForm({
          categoryId: c.categoryId,
          partnerId,
          purchaseDate: "2098-01-10",
          id,
          version,
          lines: [line(quantity)],
        });
      const p = await savePurchase(USER, form("32"), db);
      const u = await saveSettlementUnit(
        USER,
        settlementForm({ side: "payable", partnerId, documentIds: [p.id], issueDate: "2098-01-31" }),
        db,
      );
      await setDeliveryStatus(USER, { id: u.id, version: 1, to: "delivered" }, db);
      const { entryId } = await seedCash(db, {
        side: "payable",
        partnerId,
        amount: 3200,
        entryDate: "2098-02-01",
        unitId: u.id,
      });
      await write(db, u.id);
      expect(await unitRow(db, u.id)).toMatchObject({
        clearingAmount: 3200,
        cashProgress: "paid",
        hasBeenFullySettled: true,
      });

      await savePurchase(USER, form("", 1, p.id), db);
      expect(await unitRow(db, u.id)).toMatchObject({
        deliveryStatus: "undelivered",
        cashProgress: "unpaid",
        clearingAmount: 0,
        allocatedTotal: 0,
        hasBeenFullySettled: false,
        needsSettlement: false,
      });
      expect(
        (await db.select().from(cashAllocations).where(eq(cashAllocations.settlementUnitId, u.id))).every(
          (a) => a.cancelled,
        ),
      ).toBe(true);
      expect(await readPartnerBalance(db, partnerId, "payable")).toBe(3200);
      expect(await db.select().from(cashEntries).where(eq(cashEntries.partnerId, partnerId))).toEqual([
        expect.objectContaining({ id: entryId, amount: 3200, cancelled: false }),
      ]);
    });
  });
});
