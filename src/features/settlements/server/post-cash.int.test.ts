// 責務: 入金／出金の登録（postCash。設計 §4.1・§5.3）と、入金を登録した請求／支払の締め直し（§4.4。Task 2 の結合の補い）の結合テスト。日付は 2098 年
import { and, eq } from "drizzle-orm";
import { describe, expect, test } from "vitest";

import { savePurchase } from "@/features/purchases";
import type { Db } from "@/platform/db/client";
import {
  cashAllocations,
  cashEntries,
  salesDocuments,
  settlementUnits,
  settlementUnitVersions,
} from "@/platform/db/schema";
import { NOT_FOUND_MESSAGE } from "@/platform/errors";
import { runInTransaction } from "@/platform/tx/run-in-transaction";
import {
  insertSale,
  lineForm,
  purchaseForm,
  REDUCED,
  seedCategory,
  seedPartner,
  USER,
} from "@/testing/purchase-fixtures";
import { seedAdjustmentCategory, seedInvoices, seedOffset, settlementForm } from "@/testing/settlement-fixtures";
import { withRollback } from "@/testing/with-rollback";

import { AutoCreateInput } from "../rules/auto-create";
import { cashClosedCopy, PostCashInput } from "../rules/cash";
import { payableWeightBlocked } from "../rules/settlement-input";
import { detailCashLabel } from "../rules/settlement-text";
import { autoCreateSettlementUnits } from "./auto-create-settlement-units";
import { readPartnerBalance, readUnitAllocations } from "./cash-state";
import { closeSettlementUnit } from "./close-settlement-unit";
import { postCash } from "./post-cash";
import { saveSettlementUnit } from "./save-settlement-unit";
import { setDeliveryStatus } from "./set-delivery-status";
import { voidSettlementUnit } from "./void-settlement-unit";

const unitRow = async (db: Db, id: string) =>
  (await db.select().from(settlementUnits).where(eq(settlementUnits.id, id)))[0];
const versionCount = async (db: Db, id: string) =>
  (await db.select().from(settlementUnitVersions).where(eq(settlementUnitVersions.unitId, id))).length;
const entriesOf = (db: Db, partnerId: string) =>
  db.select().from(cashEntries).where(eq(cashEntries.partnerId, partnerId));
const allocationsOf = (db: Db, unitId: string) =>
  db.select().from(cashAllocations).where(eq(cashAllocations.settlementUnitId, unitId));
const post = (
  db: Db,
  unitId: string,
  amount: number,
  o: { side?: "receivable" | "payable"; entryDate?: string; memo?: string } = {},
) =>
  postCash(
    USER,
    PostCashInput.parse({
      unitId,
      side: o.side ?? "receivable",
      amount,
      entryDate: o.entryDate ?? "2098-02-01",
      memo: o.memo,
    }),
    db,
  );

/** 仕入先 1 つと、支払を作る関数（内税の仕入 1 件。対象額 = 数量 × 100 円）。quantity が空なら清算重量が未確定の仕入 */
async function seedBills(db: Db) {
  const standard = await seedCategory(db);
  const weight = await seedCategory(db, { pricingMode: "weight_settlement" });
  const partnerId = await seedPartner(db);
  const bill = async (quantity: string) => {
    const c = quantity === "" ? weight : standard;
    const form = (q: string, id: string | null = null, version: number | null = null) =>
      purchaseForm({
        categoryId: c.categoryId,
        partnerId,
        purchaseDate: "2098-01-10",
        id,
        version,
        lines: [
          q === ""
            ? lineForm({ specId: c.specId, pricingMode: "weight_settlement", quantity: "", grossQuantity: "40" })
            : lineForm({ specId: c.specId, quantity: q, unitPrice: "100", unitPriceTaxMode: "inclusive" }),
        ],
      });
    const p = await savePurchase(USER, form(quantity), db);
    const u = await saveSettlementUnit(
      USER,
      settlementForm({ side: "payable", partnerId, documentIds: [p.id], issueDate: "2098-01-31" }),
      db,
    );
    return { unitId: u.id, edit: (q: string) => savePurchase(USER, form(q, p.id, 1), db) };
  };
  return { partnerId, bill };
}

describe("postCash", () => {
  test("対象額ちょうど: 決済済み・余りなし。入金の行（取引先・メモ）と充当 1 行（充当日 = 入金日）", async () => {
    await withRollback(async (db) => {
      const s = await seedInvoices(db, "2098");
      const { unitId } = await s.invoice("50");
      expect(await post(db, unitId, 5000, { memo: " 振込 " })).toEqual({ overpay: null });
      const [entry] = await entriesOf(db, s.customerId);
      expect(entry).toMatchObject({
        side: "receivable",
        amount: 5000,
        entryDate: "2098-02-01",
        memo: "振込",
        createdBy: USER,
      });
      expect(await allocationsOf(db, unitId)).toEqual([
        expect.objectContaining({
          cashEntryId: entry.id,
          amount: 5000,
          allocationDate: "2098-02-01",
          cancelled: false,
        }),
      ]);
      expect(await unitRow(db, unitId)).toMatchObject({
        allocatedTotal: 5000,
        difference: 0,
        cashProgress: "paid",
        hasBeenFullySettled: true,
      });
    });
  });

  test("一部: 一部入金・差額 3,000", async () => {
    await withRollback(async (db) => {
      const s = await seedInvoices(db, "2098");
      const { unitId } = await s.invoice("50");
      expect(await post(db, unitId, 2000)).toEqual({ overpay: null });
      expect(await unitRow(db, unitId)).toMatchObject({
        allocatedTotal: 2000,
        difference: 3000,
        cashProgress: "partial",
      });
    });
  });

  test("超過（Receipt_over_target_is_absorbed_on_save）: 入金の行は 1 行（7,000）、充当は対象額まで、余りを未充当にして知らせる", async () => {
    await withRollback(async (db) => {
      const s = await seedInvoices(db, "2098");
      const { unitId } = await s.invoice("50");
      expect(await post(db, unitId, 7000, { entryDate: "2098-02-03" })).toEqual({
        overpay: { side: "receivable", partnerId: s.customerId, amount: 2000, balance: 2000 },
      });
      const entries = await entriesOf(db, s.customerId);
      expect(entries).toEqual([expect.objectContaining({ amount: 7000, cancelled: false })]);
      expect(await allocationsOf(db, unitId)).toEqual([
        expect.objectContaining({ cashEntryId: entries[0].id, amount: 5000, allocationDate: "2098-02-03" }),
      ]);
      expect(await unitRow(db, unitId)).toMatchObject({ allocatedTotal: 5000, difference: 0, cashProgress: "paid" });
      expect(await readPartnerBalance(db, s.customerId, "receivable")).toBe(2000);
    });
  });

  test("Posting_cash_does_not_mark_needs_redelivery: 交付済の請求に満額 → 交付済のまま・決済済み。version と版の数は変わらない（F-051 (3)）", async () => {
    await withRollback(async (db) => {
      const s = await seedInvoices(db, "2098");
      const { unitId } = await s.invoice("100");
      await setDeliveryStatus(USER, { id: unitId, version: 1, to: "delivered" }, db);
      const before = await unitRow(db, unitId);
      const versions = await versionCount(db, unitId);
      await post(db, unitId, 10000);
      expect(await unitRow(db, unitId)).toMatchObject({
        deliveryStatus: "delivered",
        cashProgress: "paid",
        version: before.version,
      });
      expect(await versionCount(db, unitId)).toBe(versions);
    });
  });

  test("Posted_cash_transaction_amount_is_not_rewritten・Billed_sale_increase_via_use_case_needs_settlement・Given_settled_when_invoice_increases_then_needs_settlement: 交付済・入金済の後に販売を増額 → 入金の行はそのまま・要精算・未決済・再交付必要。要精算の請求には登録できる", async () => {
    await withRollback(async (db) => {
      const s = await seedInvoices(db, "2098");
      const x = await s.invoice("100");
      await setDeliveryStatus(USER, { id: x.unitId, version: 1, to: "delivered" }, db);
      await post(db, x.unitId, 10000);
      await x.edit("120");
      expect(await entriesOf(db, s.customerId)).toEqual([expect.objectContaining({ amount: 10000, cancelled: false })]);
      expect(await unitRow(db, x.unitId)).toMatchObject({
        targetAmount: 12000,
        difference: 2000,
        needsSettlement: true,
        hasBeenFullySettled: true,
        deliveryStatus: "needs_redelivery",
      });
      // Given_settled_when_invoice_increases_then_needs_settlement: 決済の表示は未決済
      expect(detailCashLabel((await unitRow(db, x.unitId)).cashProgress)).toBe("未決済");

      await post(db, x.unitId, 2000, { entryDate: "2098-02-10" });
      expect(await unitRow(db, x.unitId)).toMatchObject({
        allocatedTotal: 12000,
        difference: 0,
        cashProgress: "paid",
        needsSettlement: false,
      });
    });
  });

  test("Billed_purchase_increase_via_use_case_needs_settlement: 出金済の後に仕入を増額 → 出金の行はそのまま・要精算", async () => {
    await withRollback(async (db) => {
      const s = await seedBills(db);
      const x = await s.bill("100");
      expect((await unitRow(db, x.unitId)).targetAmount).toBe(10000);
      await post(db, x.unitId, 10000, { side: "payable" });
      await x.edit("120");
      expect(await entriesOf(db, s.partnerId)).toEqual([
        expect.objectContaining({ side: "payable", amount: 10000, cancelled: false }),
      ]);
      expect(await unitRow(db, x.unitId)).toMatchObject({
        targetAmount: 12000,
        difference: 2000,
        needsSettlement: true,
        hasBeenFullySettled: true,
      });
    });
  });

  test("Payable_with_unconfirmed_weight_blocks_payment_registration: 清算重量未確定の支払には出金できず、出金の行は無い", async () => {
    await withRollback(async (db) => {
      const s = await seedBills(db);
      const { unitId } = await s.bill("");
      expect(await unitRow(db, unitId)).toMatchObject({ cashProgress: "unpaid", hasBeenFullySettled: false });
      await expect(post(db, unitId, 1000, { side: "payable" })).rejects.toMatchObject({
        code: "rule_violation",
        message: payableWeightBlocked("出金").fact,
      });
      expect(await entriesOf(db, s.partnerId)).toEqual([]);
    });
  });

  test("クローズ扱い: 満額の後にもう 1 回は止まり、入金の行は増えない", async () => {
    await withRollback(async (db) => {
      const s = await seedInvoices(db, "2098");
      const { unitId } = await s.invoice("50");
      await post(db, unitId, 5000);
      await expect(post(db, unitId, 100)).rejects.toMatchObject({
        code: "rule_violation",
        message: cashClosedCopy("receivable").fact,
      });
      expect(await entriesOf(db, s.customerId)).toHaveLength(1);
    });
  });

  test("クローズ扱い: 調整で対象額 0 の請求（決済済み）にも登録できない", async () => {
    await withRollback(async (db) => {
      const customerId = await seedPartner(db, { isSupplier: false, isCustomer: true });
      const c = await seedCategory(db);
      const adj = await seedAdjustmentCategory(db);
      await insertSale(
        db,
        { documentNumber: `S-209801-${crypto.randomUUID().slice(0, 8)}`, salesDate: "2098-01-05", customerId },
        [{ specId: c.specId, sourcePartnerId: null, quantity: "10", unitPriceTaxMode: "inclusive" }],
      );
      const [sale] = await db
        .select({ id: salesDocuments.id })
        .from(salesDocuments)
        .where(eq(salesDocuments.customerId, customerId));
      const u = await saveSettlementUnit(
        USER,
        settlementForm({
          side: "receivable",
          partnerId: customerId,
          documentIds: [sale.id],
          issueDate: "2098-01-31",
          adjustments: [
            {
              specId: adj.specId,
              quantity: "1",
              unitPrice: "-1000",
              unitPriceTaxMode: "inclusive",
              taxCategoryId: REDUCED,
            },
          ],
        }),
        db,
      );
      expect(await unitRow(db, u.id)).toMatchObject({ targetAmount: 0, cashProgress: "paid" });
      await expect(post(db, u.id, 100)).rejects.toThrow(cashClosedCopy("receivable").fact);
    });
  });

  test("取り消した請求・side の違う入力・無い請求は not_found", async () => {
    await withRollback(async (db) => {
      const s = await seedInvoices(db, "2098");
      const voided = await s.invoice("10");
      await voidSettlementUnit(USER, { id: voided.unitId, version: 1 }, db);
      await expect(post(db, voided.unitId, 1000)).rejects.toThrow(NOT_FOUND_MESSAGE);
      const live = await s.invoice("10");
      await expect(post(db, live.unitId, 1000, { side: "payable" })).rejects.toThrow(NOT_FOUND_MESSAGE);
      await expect(post(db, crypto.randomUUID(), 1000)).rejects.toThrow(NOT_FOUND_MESSAGE);
      expect(await entriesOf(db, s.customerId)).toEqual([]);
    });
  });

  test("Void_unit_leaves_receipt_unallocated: 入金した請求を削除 → 入金は取消でない 1,000・取り消していない充当なし・未充当 1,000", async () => {
    await withRollback(async (db) => {
      const s = await seedInvoices(db, "2098");
      const { unitId } = await s.invoice("10");
      await post(db, unitId, 1000);
      await voidSettlementUnit(USER, { id: unitId, version: 1 }, db);
      const [entry] = await entriesOf(db, s.customerId);
      expect(entry).toMatchObject({ amount: 1000, cancelled: false });
      const live = await db
        .select()
        .from(cashAllocations)
        .where(and(eq(cashAllocations.cashEntryId, entry.id), eq(cashAllocations.cancelled, false)));
      expect(live).toEqual([]);
      expect(await readPartnerBalance(db, s.customerId, "receivable")).toBe(1000);
    });
  });

  test("Pipeline_via_auto_create_then_cash（入金まで）: 自動作成した請求に満額を入金 → 決済済み・未充当 0", async () => {
    await withRollback(async (db) => {
      const c = await seedCategory(db);
      const customerId = await seedPartner(db, { isSupplier: false, isCustomer: true });
      await insertSale(
        db,
        { documentNumber: `S-209803-${crypto.randomUUID().slice(0, 8)}`, salesDate: "2098-03-10", customerId },
        [{ specId: c.specId, sourcePartnerId: null, quantity: "30", unitPriceTaxMode: "inclusive" }],
      );
      await autoCreateSettlementUnits(
        USER,
        AutoCreateInput.parse({
          side: "receivable",
          from: "2098-03-01",
          to: "2098-03-31",
          selections: [{ partnerId: customerId, categoryIds: [c.categoryId] }],
        }),
        "2098-04-15",
        db,
      );
      const [unit] = await db.select().from(settlementUnits).where(eq(settlementUnits.partnerId, customerId));
      expect(unit).toMatchObject({ targetAmount: 3000, cashProgress: "unpaid" });
      expect(await post(db, unit.id, unit.targetAmount, { entryDate: "2098-04-20" })).toEqual({ overpay: null });
      expect(await unitRow(db, unit.id)).toMatchObject({ cashProgress: "paid", difference: 0 });
      expect(await readPartnerBalance(db, customerId, "receivable")).toBe(0);
    });
  });

  test("Pipeline_via_auto_create_then_cash（支払の半分）: 自動作成した支払に満額を出金 → 決済済み・未充当出金 0", async () => {
    await withRollback(async (db) => {
      const s = await seedBills(db);
      const c = await seedCategory(db);
      await savePurchase(
        USER,
        purchaseForm({
          categoryId: c.categoryId,
          partnerId: s.partnerId,
          purchaseDate: "2098-03-10",
          lines: [lineForm({ specId: c.specId, quantity: "80", unitPrice: "100", unitPriceTaxMode: "inclusive" })],
        }),
        db,
      );
      await autoCreateSettlementUnits(
        USER,
        AutoCreateInput.parse({
          side: "payable",
          from: "2098-03-01",
          to: "2098-03-31",
          selections: [{ partnerId: s.partnerId, categoryIds: [c.categoryId] }],
        }),
        "2098-04-15",
        db,
      );
      const [unit] = await db.select().from(settlementUnits).where(eq(settlementUnits.partnerId, s.partnerId));
      expect(unit).toMatchObject({ side: "payable", targetAmount: 8000, cashProgress: "unpaid" });
      expect(await post(db, unit.id, 8000, { side: "payable", entryDate: "2098-04-20" })).toEqual({ overpay: null });
      expect(await unitRow(db, unit.id)).toMatchObject({ cashProgress: "paid", difference: 0 });
      expect(await readPartnerBalance(db, s.partnerId, "payable")).toBe(0);
    });
  });
});

describe("入金を登録した請求／支払の締め直し（設計 §4.3・§4.4）", () => {
  test("充当が 2 行ある請求を減額: 入金日の新しい方から外し、一部なら残す額の行（充当日は元のまま）", async () => {
    await withRollback(async (db) => {
      const s = await seedInvoices(db, "2098");
      const x = await s.invoice("50");
      // 同じトランザクションの行は作成時刻が同じなので、入金日で順を決める
      await post(db, x.unitId, 2000, { entryDate: "2098-02-05" });
      await post(db, x.unitId, 3000, { entryDate: "2098-02-01" });
      const entries = await entriesOf(db, s.customerId);
      const older = entries.find((e) => e.entryDate === "2098-02-01")!;
      await x.edit("15");
      expect(await unitRow(db, x.unitId)).toMatchObject({
        targetAmount: 1500,
        allocatedTotal: 1500,
        difference: 0,
        cashProgress: "paid",
      });
      expect(await readUnitAllocations(db, x.unitId)).toEqual([
        expect.objectContaining({ cashEntryId: older.id, amount: 1500, allocationDate: "2098-02-01" }),
      ]);
      expect(await readPartnerBalance(db, s.customerId, "receivable")).toBe(3500);
      expect(await entriesOf(db, s.customerId)).toHaveLength(2);
    });
  });

  test("S4: 一部入金 4,000 の請求（10,000）を 3,000 に減額 → 差額 0・決済済み・未充当 1,000", async () => {
    await withRollback(async (db) => {
      const s = await seedInvoices(db, "2098");
      const x = await s.invoice("100");
      await post(db, x.unitId, 4000);
      expect(await unitRow(db, x.unitId)).toMatchObject({ cashProgress: "partial", hasBeenFullySettled: false });
      await x.edit("30");
      expect(await unitRow(db, x.unitId)).toMatchObject({
        targetAmount: 3000,
        allocatedTotal: 3000,
        difference: 0,
        cashProgress: "paid",
        needsSettlement: false,
      });
      expect(await readPartnerBalance(db, s.customerId, "receivable")).toBe(1000);
    });
  });

  test("S2: 出金 7,000 の支払を 5,000 に減額 → 差額 0・決済済み・未充当出金 2,000、出金の行はそのまま", async () => {
    await withRollback(async (db) => {
      const s = await seedBills(db);
      const x = await s.bill("70");
      await post(db, x.unitId, 7000, { side: "payable" });
      await x.edit("50");
      expect(await unitRow(db, x.unitId)).toMatchObject({
        targetAmount: 5000,
        allocatedTotal: 5000,
        difference: 0,
        cashProgress: "paid",
      });
      expect(await readPartnerBalance(db, s.partnerId, "payable")).toBe(2000);
      expect(await entriesOf(db, s.partnerId)).toEqual([expect.objectContaining({ amount: 7000, cancelled: false })]);
    });
  });

  test("相殺のある請求と支払も、締め直しで止まらない（相殺は上限まで縮む）", async () => {
    await withRollback(async (db) => {
      const s = await seedInvoices(db, "2098");
      const x = await s.invoice("50");
      const payable = await saveSettlementUnit(
        USER,
        settlementForm({ side: "payable", partnerId: s.supplierId, issueDate: "2098-01-31" }),
        db,
      );
      await seedOffset(db, {
        partnerId: s.customerId,
        receivableUnitId: x.unitId,
        payableUnitId: payable.id,
        amount: 1000,
        offsetDate: "2098-02-10",
      });
      await x.edit("40");
      // 支払は清算額 0 なので相殺上限 0、相殺は 0 に縮む
      expect(await unitRow(db, x.unitId)).toMatchObject({ offsetAmount: 0, targetAmount: 4000 });
      await runInTransaction(db, USER, (tx) => closeSettlementUnit(tx, payable.id, "reclosed"));
      expect(await unitRow(db, payable.id)).toMatchObject({ offsetAmount: 0, targetAmount: 0 });
    });
  });
});
