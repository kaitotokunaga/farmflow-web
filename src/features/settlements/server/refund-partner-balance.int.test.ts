// 責務: 未充当の返金／返還（refundPartnerBalance。設計 §4.7・§5.3）の結合テスト。日付は 2098 年
import { and, eq } from "drizzle-orm";
import { describe, expect, test } from "vitest";

import type { Db } from "@/platform/db/client";
import {
  cashAllocations,
  cashEntries,
  cashEntryBalances,
  cashRefundAllocations,
  partners,
  settlementUnits,
  settlementUnitVersions,
} from "@/platform/db/schema";
import { NOT_FOUND_MESSAGE } from "@/platform/errors";
import { seedPartner, USER } from "@/testing/purchase-fixtures";
import { seedCash, seedInvoices } from "@/testing/settlement-fixtures";
import { withRollback } from "@/testing/with-rollback";

import { ApplyPartnerBalanceInput, CASH_MESSAGES, PostCashInput, RefundPartnerBalanceInput } from "../rules/cash";
import { applyPartnerBalance } from "./apply-partner-balance";
import { readPartnerBalance } from "./cash-state";
import { postCash } from "./post-cash";
import { refundPartnerBalance } from "./refund-partner-balance";

type Side = "receivable" | "payable";
const refund = (db: Db, partnerId: string, amount: number, refundDate: string, side: Side = "receivable") =>
  refundPartnerBalance(USER, RefundPartnerBalanceInput.parse({ partnerId, side, amount, refundDate }), db);
/** 請求に入れない入金（全部が未充当） */
const unallocated = (db: Db, partnerId: string, amount: number, entryDate: string, side: Side = "receivable") =>
  seedCash(db, { side, partnerId, amount, entryDate: entryDate as never });
const negativeRows = async (db: Db, partnerId: string) =>
  (await db.select().from(cashEntries).where(eq(cashEntries.partnerId, partnerId))).filter((e) => e.amount < 0);
const liveRefundLinks = async (db: Db, refundEntryId: string) =>
  db
    .select()
    .from(cashRefundAllocations)
    .where(and(eq(cashRefundAllocations.refundEntryId, refundEntryId), eq(cashRefundAllocations.cancelled, false)));
const unallocatedOf = async (db: Db, entryId: string) =>
  (await db.select().from(cashEntryBalances).where(eq(cashEntryBalances.cashEntryId, entryId)))[0].unallocatedAmount;

describe("refundPartnerBalance", () => {
  test("Apply_and_refund_partner_balance: 充当の後に入った入金 50,000 を返金。負の行と返金充当 1 行、原資の未充当 0", async () => {
    await withRollback(async (db) => {
      const s = await seedInvoices(db, "2098");
      await unallocated(db, s.customerId, 200000, "2098-08-01");
      const x = await s.invoice("3000");
      await applyPartnerBalance(
        USER,
        ApplyPartnerBalanceInput.parse({
          unitId: x.unitId,
          side: "receivable",
          amount: 200000,
          allocationDate: "2098-09-05",
        }),
        db,
      );
      const [unit] = await db.select().from(settlementUnits).where(eq(settlementUnits.id, x.unitId));
      expect(unit).toMatchObject({ allocatedTotal: 200000, difference: 100000 });
      expect(await readPartnerBalance(db, s.customerId, "receivable")).toBe(0);
      const applied = await db
        .select()
        .from(cashAllocations)
        .where(and(eq(cashAllocations.settlementUnitId, x.unitId), eq(cashAllocations.cancelled, false)));
      expect(applied).toEqual([expect.objectContaining({ amount: 200000, allocationDate: "2098-09-05" })]);

      const source = await unallocated(db, s.customerId, 50000, "2098-09-06");
      await refund(db, s.customerId, 50000, "2098-09-07");
      expect(await readPartnerBalance(db, s.customerId, "receivable")).toBe(0);
      const rows = await negativeRows(db, s.customerId);
      expect(rows).toHaveLength(1);
      const [row] = rows;
      expect(row).toMatchObject({
        amount: -50000,
        entryDate: "2098-09-07",
        memo: "未充当入金の返金",
        cancelled: false,
      });
      expect(await liveRefundLinks(db, row.id)).toEqual([
        expect.objectContaining({ sourceEntryId: source.entryId, amount: 50000, side: "receivable" }),
      ]);
      expect(await unallocatedOf(db, source.entryId)).toBe(0);
    });
  });

  test("S23（Refund_fifo_links_*）: 3,000 と 2,000 から 5,000 を返金 → 負の行 1・返金充当 2（3,000・2,000）・未充当 0", async () => {
    await withRollback(async (db) => {
      const partnerId = await seedPartner(db, { isSupplier: false, isCustomer: true });
      const a = await unallocated(db, partnerId, 3000, "2098-08-01");
      const b = await unallocated(db, partnerId, 2000, "2098-08-02");
      await refund(db, partnerId, 5000, "2098-08-10");
      const rows = await negativeRows(db, partnerId);
      expect(rows).toHaveLength(1);
      const links = await liveRefundLinks(db, rows[0].id);
      expect(links).toHaveLength(2);
      expect(links).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ sourceEntryId: a.entryId, amount: 3000 }),
          expect.objectContaining({ sourceEntryId: b.entryId, amount: 2000 }),
        ]),
      );
      expect(await readPartnerBalance(db, partnerId, "receivable")).toBe(0);
    });
  });

  test("S22: 10,000 から 3,000・2,000 の 2 回 → 負の行 2・返金充当 2・未充当 5,000", async () => {
    await withRollback(async (db) => {
      const partnerId = await seedPartner(db, { isSupplier: false, isCustomer: true });
      const a = await unallocated(db, partnerId, 10000, "2098-08-01");
      await refund(db, partnerId, 3000, "2098-08-21");
      await refund(db, partnerId, 2000, "2098-08-22");
      const rows = await negativeRows(db, partnerId);
      expect(rows.map((r) => r.amount).sort()).toEqual([-2000, -3000]);
      const links = [...(await liveRefundLinks(db, rows[0].id)), ...(await liveRefundLinks(db, rows[1].id))];
      expect(links).toHaveLength(2);
      expect(links.every((l) => l.sourceEntryId === a.entryId)).toBe(true);
      expect(await readPartnerBalance(db, partnerId, "receivable")).toBe(5000);
    });
  });

  test("Refund_rejects_date_before_source_receipt: 返金日より後の入金しか無ければ止まり、負の行はできない", async () => {
    await withRollback(async (db) => {
      const partnerId = await seedPartner(db, { isSupplier: false, isCustomer: true });
      await unallocated(db, partnerId, 50000, "2098-08-20");
      await expect(refund(db, partnerId, 50000, "2098-08-10")).rejects.toMatchObject({
        code: "rule_violation",
        message: CASH_MESSAGES.refundBeforeEntry,
      });
      expect(await negativeRows(db, partnerId)).toEqual([]);
    });
  });

  test("Partner_refund_clears_unallocated_receipt: 5,000 の請求に 7,000 → 未充当 2,000 → 2,000 を返金 → 未充当 0。原資が充てた請求の行と版は変わらない", async () => {
    await withRollback(async (db) => {
      const s = await seedInvoices(db, "2098");
      const x = await s.invoice("50");
      await postCash(
        USER,
        PostCashInput.parse({ unitId: x.unitId, side: "receivable", amount: 7000, entryDate: "2098-08-20" }),
        db,
      );
      expect(await readPartnerBalance(db, s.customerId, "receivable")).toBe(2000);
      const unitOf = async () => (await db.select().from(settlementUnits).where(eq(settlementUnits.id, x.unitId)))[0];
      const versionsOf = async () =>
        (await db.select().from(settlementUnitVersions).where(eq(settlementUnitVersions.unitId, x.unitId))).length;
      const [unitBefore, versionsBefore] = [await unitOf(), await versionsOf()];
      await refund(db, s.customerId, 2000, "2098-08-21");
      expect(await readPartnerBalance(db, s.customerId, "receivable")).toBe(0);
      expect(await unitOf()).toEqual(unitBefore);
      expect(await versionsOf()).toBe(versionsBefore);
    });
  });

  test("未充当を超える額・未充当 0 は止まる。別の取引先の入金は使わない", async () => {
    await withRollback(async (db) => {
      const partnerId = await seedPartner(db, { isSupplier: false, isCustomer: true });
      const other = await seedPartner(db, { isSupplier: false, isCustomer: true });
      await unallocated(db, other, 9000, "2098-08-01");
      await expect(refund(db, partnerId, 1, "2098-08-10")).rejects.toMatchObject({
        code: "rule_violation",
        message: CASH_MESSAGES.refundOverBalance,
      });
      await unallocated(db, partnerId, 3000, "2098-08-01");
      await expect(refund(db, partnerId, 3001, "2098-08-10")).rejects.toThrow(CASH_MESSAGES.refundOverBalance);
      expect(await negativeRows(db, partnerId)).toEqual([]);
      expect(await readPartnerBalance(db, other, "receivable")).toBe(9000);
    });
  });

  test("支払の側は返還（memo「未充当出金の返還」）。停止中の取引先も返せる", async () => {
    await withRollback(async (db) => {
      const partnerId = await seedPartner(db);
      await db.update(partners).set({ isSuspended: true }).where(eq(partners.id, partnerId));
      await unallocated(db, partnerId, 4000, "2098-08-01", "payable");
      await refund(db, partnerId, 1500, "2098-08-10", "payable");
      const [row] = await negativeRows(db, partnerId);
      expect(row).toMatchObject({ side: "payable", amount: -1500, memo: "未充当出金の返還" });
      expect(await readPartnerBalance(db, partnerId, "payable")).toBe(2500);
    });
  });

  test("入力のメモはそのまま。無い取引先・自社は not_found", async () => {
    await withRollback(async (db) => {
      const partnerId = await seedPartner(db, { isSupplier: false, isCustomer: true });
      await unallocated(db, partnerId, 1000, "2098-08-01");
      await refundPartnerBalance(
        USER,
        RefundPartnerBalanceInput.parse({
          partnerId,
          side: "receivable",
          amount: 1000,
          refundDate: "2098-08-02",
          memo: " 振込で返した ",
        }),
        db,
      );
      expect((await negativeRows(db, partnerId))[0].memo).toBe("振込で返した");
      await expect(refund(db, "00000000-0000-4000-8000-000000000000", 1, "2098-08-02")).rejects.toThrow(
        NOT_FOUND_MESSAGE,
      );
      const [self] = await db.select().from(partners).where(eq(partners.isSystemCompany, true));
      await expect(refund(db, self.id, 1, "2098-08-02")).rejects.toThrow(NOT_FOUND_MESSAGE);
    });
  });
});
