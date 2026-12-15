// 責務: 未充当の充当（applyPartnerBalance。設計 §4.2・§5.3）の結合テスト。日付は 2098 年
import { eq } from "drizzle-orm";
import { describe, expect, test } from "vitest";

import { savePurchase } from "@/features/purchases";
import type { Db } from "@/platform/db/client";
import { cashAllocations, cashEntries, settlementUnits } from "@/platform/db/schema";
import { NOT_FOUND_MESSAGE } from "@/platform/errors";
import { lineForm, purchaseForm, seedCategory, seedPartner, USER } from "@/testing/purchase-fixtures";
import { seedCash, seedInvoices, settlementForm } from "@/testing/settlement-fixtures";
import { withRollback } from "@/testing/with-rollback";

import { ApplyPartnerBalanceInput, CASH_MESSAGES, noRoomCopy, PostCashInput } from "../rules/cash";
import { payableWeightBlocked } from "../rules/settlement-input";
import { applyPartnerBalance } from "./apply-partner-balance";
import { readPartnerBalance } from "./cash-state";
import { postCash } from "./post-cash";
import { saveSettlementUnit } from "./save-settlement-unit";
import { voidSettlementUnit } from "./void-settlement-unit";

const unitRow = async (db: Db, id: string) =>
  (await db.select().from(settlementUnits).where(eq(settlementUnits.id, id)))[0];
const liveAllocationsOf = async (db: Db, unitId: string) =>
  (await db.select().from(cashAllocations).where(eq(cashAllocations.settlementUnitId, unitId))).filter(
    (a) => !a.cancelled,
  );
const apply = (db: Db, unitId: string, amount: number, allocationDate = "2098-09-10", side = "receivable") =>
  applyPartnerBalance(USER, ApplyPartnerBalanceInput.parse({ unitId, side, amount, allocationDate }), db);
/** 請求に入れない入金（全部が未充当） */
const unallocated = (db: Db, partnerId: string, amount: number, entryDate: string) =>
  seedCash(db, { side: "receivable", partnerId, amount, entryDate: entryDate as never });

describe("applyPartnerBalance", () => {
  test("Void_unallocated_receipt_applies_to_next_invoice（S10）: 削除した請求の入金を次の請求に充てる。入金の行は増えない", async () => {
    await withRollback(async (db) => {
      const s = await seedInvoices(db, "2098");
      const first = await s.invoice("10");
      await postCash(
        USER,
        PostCashInput.parse({ unitId: first.unitId, side: "receivable", amount: 1000, entryDate: "2098-08-15" }),
        db,
      );
      await voidSettlementUnit(USER, { id: first.unitId, version: 1 }, db);
      const [entry] = await db.select().from(cashEntries).where(eq(cashEntries.partnerId, s.customerId));
      const next = await s.invoice("10");

      await apply(db, next.unitId, 1000, "2098-09-05");
      expect(await unitRow(db, next.unitId)).toMatchObject({
        cashProgress: "paid",
        difference: 0,
        allocatedTotal: 1000,
      });
      expect(await readPartnerBalance(db, s.customerId, "receivable")).toBe(0);
      expect(await db.select().from(cashEntries).where(eq(cashEntries.partnerId, s.customerId))).toHaveLength(1);
      expect(await liveAllocationsOf(db, next.unitId)).toEqual([
        expect.objectContaining({ cashEntryId: entry.id, amount: 1000, allocationDate: "2098-09-05" }),
      ]);
    });
  });

  test("FIFO: 入金日の古い入金から充てる（300 と 500 の未充当から 600 → 300 と 300）", async () => {
    await withRollback(async (db) => {
      const s = await seedInvoices(db, "2098");
      const older = await unallocated(db, s.customerId, 300, "2098-09-01");
      const newer = await unallocated(db, s.customerId, 500, "2098-09-03");
      const x = await s.invoice("6");
      await apply(db, x.unitId, 600);
      const rows = await liveAllocationsOf(db, x.unitId);
      expect(rows).toHaveLength(2);
      expect(rows).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ cashEntryId: older.entryId, amount: 300, allocationDate: "2098-09-10" }),
          expect.objectContaining({ cashEntryId: newer.entryId, amount: 300, allocationDate: "2098-09-10" }),
        ]),
      );
      expect(await unitRow(db, x.unitId)).toMatchObject({ allocatedTotal: 600, cashProgress: "paid" });
      expect(await readPartnerBalance(db, s.customerId, "receivable")).toBe(200);
    });
  });

  test("Apply_rejects_allocation_date_before_receipt_date: 充当日より後の入金しか無ければ止まり、充当は増えない", async () => {
    await withRollback(async (db) => {
      const s = await seedInvoices(db, "2098");
      await unallocated(db, s.customerId, 200000, "2098-09-10");
      const x = await s.invoice("3000");
      await expect(apply(db, x.unitId, 200000, "2098-09-05")).rejects.toMatchObject({
        code: "rule_violation",
        message: CASH_MESSAGES.allocationBeforeEntry,
      });
      expect(await liveAllocationsOf(db, x.unitId)).toEqual([]);
    });
  });

  test("未充当を超える額は止まる。別の取引先の入金は使わない", async () => {
    await withRollback(async (db) => {
      const s = await seedInvoices(db, "2098");
      const otherCustomer = await seedPartner(db, { isSupplier: false, isCustomer: true });
      await unallocated(db, otherCustomer, 5000, "2098-09-01");
      await unallocated(db, s.customerId, 300, "2098-09-01");
      const x = await s.invoice("10");
      await expect(apply(db, x.unitId, 400)).rejects.toThrow(CASH_MESSAGES.overBalance);
      expect(await liveAllocationsOf(db, x.unitId)).toEqual([]);
    });
  });

  test("差額を超える額は差額まで。差額 0 では充てられない", async () => {
    await withRollback(async (db) => {
      const s = await seedInvoices(db, "2098");
      await unallocated(db, s.customerId, 1000, "2098-09-01");
      const x = await s.invoice("6");
      await apply(db, x.unitId, 1000);
      expect(await unitRow(db, x.unitId)).toMatchObject({ allocatedTotal: 600, difference: 0, cashProgress: "paid" });
      expect(await readPartnerBalance(db, s.customerId, "receivable")).toBe(400);
      await expect(apply(db, x.unitId, 100)).rejects.toMatchObject({
        code: "rule_violation",
        message: noRoomCopy("receivable").message,
      });
    });
  });

  test("清算重量未確定の支払には充てられない。side の違う入力は not_found", async () => {
    await withRollback(async (db) => {
      const c = await seedCategory(db, { pricingMode: "weight_settlement" });
      const partnerId = await seedPartner(db);
      const p = await savePurchase(
        USER,
        purchaseForm({
          categoryId: c.categoryId,
          partnerId,
          purchaseDate: "2098-01-10",
          lines: [lineForm({ specId: c.specId, pricingMode: "weight_settlement", quantity: "", grossQuantity: "40" })],
        }),
        db,
      );
      const u = await saveSettlementUnit(
        USER,
        settlementForm({ side: "payable", partnerId, documentIds: [p.id], issueDate: "2098-01-31" }),
        db,
      );
      await seedCash(db, { side: "payable", partnerId, amount: 1000, entryDate: "2098-09-01" });
      await expect(apply(db, u.id, 500, "2098-09-10", "payable")).rejects.toThrow(payableWeightBlocked("充当").fact);
      await expect(apply(db, u.id, 500)).rejects.toThrow(NOT_FOUND_MESSAGE);
    });
  });
});
