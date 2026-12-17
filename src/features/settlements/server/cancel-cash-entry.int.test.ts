// 責務: 入金／出金の取消（cancelCashEntry。設計 §4.8・§5.3・§5.4）の結合テスト。日付は 2098 年
import { and, asc, eq, lt } from "drizzle-orm";
import { describe, expect, test } from "vitest";

import { savePurchase } from "@/features/purchases";
import type { Db } from "@/platform/db/client";
import {
  cashAllocations,
  cashEntries,
  carryovers,
  cashRefundAllocations,
  offsetAmounts,
  offsets,
  settlementUnits,
  settlementUnitVersions,
} from "@/platform/db/schema";
import { lineForm, purchaseForm, seedCategory, seedPartner, USER } from "@/testing/purchase-fixtures";
import { seedCash, seedInvoices, seedOffsetParties, seenOf, settlementForm } from "@/testing/settlement-fixtures";
import { CONFLICT_MESSAGE } from "@/platform/errors";
import { runInTransaction } from "@/platform/tx/run-in-transaction";
import { withRollback } from "@/testing/with-rollback";

import {
  ApplyPartnerBalanceInput,
  CASH_MESSAGES,
  CancelCashEntryInput,
  PostCashInput,
  RefundPartnerBalanceInput,
} from "../rules/cash";
import { CARRYOVER_COPY, ImportCarryoversInput } from "../rules/carryover";
import { CancelOffsetInput, SelectOffsetsInput } from "../rules/offsets";
import { applyPartnerBalance } from "./apply-partner-balance";
import { cancelCashEntry } from "./cancel-cash-entry";
import { readPartnerBalance, writeSettlementState } from "./cash-state";
import { importCarryovers } from "./import-carryovers";
import { postCash } from "./post-cash";
import { refundPartnerBalance } from "./refund-partner-balance";
import { saveSettlementUnit } from "./save-settlement-unit";
import { cancelOffset } from "./cancel-offset";
import { selectOffsets } from "./select-offsets";
import { lockSettlementScope } from "./settlement-scope";

const unitRow = async (db: Db, id: string) =>
  (await db.select().from(settlementUnits).where(eq(settlementUnits.id, id)))[0];
const entryRow = async (db: Db, id: string) => (await db.select().from(cashEntries).where(eq(cashEntries.id, id)))[0];
/** seen を渡さなければ、今その入金を開いた画面が見るもの */
const cancel = async (
  db: Db,
  entryId: string,
  cancelRefundIds: string[] = [],
  seen?: Awaited<ReturnType<typeof seenOf>>,
) =>
  cancelCashEntry(
    USER,
    CancelCashEntryInput.parse({ entryId, cancelRefundIds, ...(seen ?? (await seenOf(db, entryId))) }),
    db,
  );
/** 請求／支払から入金を登録し、その入金の id を返す */
async function post(db: Db, unitId: string, amount: number, entryDate = "2098-08-20") {
  const { partnerId } = await unitRow(db, unitId);
  const ids = async () =>
    (await db.select({ id: cashEntries.id }).from(cashEntries).where(eq(cashEntries.partnerId, partnerId))).map(
      (e) => e.id,
    );
  const before = await ids();
  await postCash(USER, PostCashInput.parse({ unitId, side: "receivable", amount, entryDate }), db);
  return (await ids()).filter((id) => !before.includes(id))[0];
}
const refund = async (db: Db, partnerId: string, amount: number, refundDate: string) => {
  await refundPartnerBalance(
    USER,
    RefundPartnerBalanceInput.parse({ partnerId, side: "receivable", amount, refundDate }),
    db,
  );
  const [r] = await db
    .select({ id: cashEntries.id })
    .from(cashEntries)
    .where(and(eq(cashEntries.partnerId, partnerId), lt(cashEntries.amount, 0), eq(cashEntries.cancelled, false)));
  return r.id;
};
const liveAllocationCount = async (db: Db) =>
  (await db.select().from(cashAllocations).where(eq(cashAllocations.cancelled, false))).length;
const versionCount = async (db: Db, unitId: string) =>
  (await db.select().from(settlementUnitVersions).where(eq(settlementUnitVersions.unitId, unitId))).length;

/** 500,000 の請求に 700,000 の入金（未充当 200,000）と 200,000 の返金（WinUI overpaidReceipt・refund200000） */
async function overpaidAndRefunded(db: Db) {
  const s = await seedInvoices(db, "2098");
  const x = await s.invoice("5000");
  const entryId = await post(db, x.unitId, 700000);
  const refundId = await refund(db, s.customerId, 200000, "2098-08-21");
  return { ...s, unitId: x.unitId, entryId, refundId };
}

describe("cancelCashEntry", () => {
  test("Full_receipt_cancel_clears_settled_flag_to_unpaid: 全額の入金を取り消すと旗を下ろして未決済。入金の行は残り取消マーク。version と版は変わらない", async () => {
    await withRollback(async (db) => {
      const s = await seedInvoices(db, "2098");
      const x = await s.invoice("10");
      const entryId = await post(db, x.unitId, 1000);
      const before = await unitRow(db, x.unitId);
      expect(before).toMatchObject({ cashProgress: "paid", hasBeenFullySettled: true });
      const versions = await versionCount(db, x.unitId);

      expect(await cancel(db, entryId)).toEqual({ overpay: null });
      expect(await unitRow(db, x.unitId)).toMatchObject({
        hasBeenFullySettled: false,
        allocatedTotal: 0,
        cashProgress: "unpaid",
        needsSettlement: false,
        version: before.version,
      });
      expect(await versionCount(db, x.unitId)).toBe(versions);
      expect(await entryRow(db, entryId)).toMatchObject({ amount: 1000, cancelled: true, cancelledBy: USER });
    });
  });

  test("旗を下ろすのは充当が 0 のときだけ: 3,000・2,000 の 2 入金の 1 つを取り消すと一部・要精算、両方で未決済", async () => {
    await withRollback(async (db) => {
      const s = await seedInvoices(db, "2098");
      const x = await s.invoice("50");
      const first = await post(db, x.unitId, 3000);
      const second = await post(db, x.unitId, 2000, "2098-08-21");
      expect(await unitRow(db, x.unitId)).toMatchObject({ cashProgress: "paid", hasBeenFullySettled: true });

      await cancel(db, first);
      expect(await unitRow(db, x.unitId)).toMatchObject({
        cashProgress: "partial",
        needsSettlement: true,
        hasBeenFullySettled: true,
      });
      await cancel(db, second);
      expect(await unitRow(db, x.unitId)).toMatchObject({
        cashProgress: "unpaid",
        needsSettlement: false,
        hasBeenFullySettled: false,
      });
    });
  });

  test("Allocation_overpay_apply_cancel_and_refund: 過入金を別の請求に充て、入金を取り消すと両方の充当が外れ、入れ直して返金できる", async () => {
    await withRollback(async (db) => {
      const s = await seedInvoices(db, "2098");
      const a = await s.invoice("100");
      const entryId = await post(db, a.unitId, 15000);
      expect(await unitRow(db, a.unitId)).toMatchObject({ difference: 0, cashProgress: "paid", allocatedTotal: 10000 });
      expect(await readPartnerBalance(db, s.customerId, "receivable")).toBe(5000);

      const b = await s.invoice("80");
      await applyPartnerBalance(
        USER,
        ApplyPartnerBalanceInput.parse({
          unitId: b.unitId,
          side: "receivable",
          amount: 5000,
          allocationDate: "2098-09-05",
        }),
        db,
      );
      expect(await unitRow(db, b.unitId)).toMatchObject({ allocatedTotal: 5000, cashProgress: "partial" });
      expect(await readPartnerBalance(db, s.customerId, "receivable")).toBe(0);
      expect(await db.select().from(cashEntries).where(eq(cashEntries.partnerId, s.customerId))).toHaveLength(1);

      await cancel(db, entryId);
      expect(await unitRow(db, a.unitId)).toMatchObject({ allocatedTotal: 0, cashProgress: "unpaid" });
      expect(await unitRow(db, b.unitId)).toMatchObject({ allocatedTotal: 0, cashProgress: "unpaid" });
      expect(await readPartnerBalance(db, s.customerId, "receivable")).toBe(0);

      await post(db, a.unitId, 15000);
      expect(await readPartnerBalance(db, s.customerId, "receivable")).toBe(5000);
      const allocations = await liveAllocationCount(db);
      await refund(db, s.customerId, 5000, "2098-08-21");
      expect(await readPartnerBalance(db, s.customerId, "receivable")).toBe(0);
      expect(await liveAllocationCount(db)).toBe(allocations);
      expect(await unitRow(db, a.unitId)).toMatchObject({ allocatedTotal: 10000 });
    });
  });

  test("S16_cancel_rejects_when_related_refund_is_kept: 実際に返した返金が残るなら止まり、何も取り消さない", async () => {
    await withRollback(async (db) => {
      const x = await overpaidAndRefunded(db);
      await expect(cancel(db, x.entryId)).rejects.toMatchObject({
        code: "rule_violation",
        message: "実際に返した返金20万が残っているときは、この入金を取り消せません。",
      });
      expect((await entryRow(db, x.entryId)).cancelled).toBe(false);
      expect((await entryRow(db, x.refundId)).cancelled).toBe(false);
    });
  });

  test("S16_cancel_also_cancels_refund_when_not_actually_refunded: 返していない返金は一緒に取り消す", async () => {
    await withRollback(async (db) => {
      const x = await overpaidAndRefunded(db);
      expect(await cancel(db, x.entryId, [x.refundId])).toEqual({ overpay: null });
      expect((await entryRow(db, x.entryId)).cancelled).toBe(true);
      expect((await entryRow(db, x.refundId)).cancelled).toBe(true);
      expect(
        await db.select().from(cashRefundAllocations).where(eq(cashRefundAllocations.cancelled, false)),
      ).toHaveLength(0);
      expect(await readPartnerBalance(db, x.customerId, "receivable")).toBe(0);
      expect(await unitRow(db, x.unitId)).toMatchObject({ difference: 500000, allocatedTotal: 0 });
    });
  });

  test("S18: 返金だけを取り消すと入金は生き、未充当が戻って知らせる（額は未充当の前後の差）", async () => {
    await withRollback(async (db) => {
      const s = await seedInvoices(db, "2098");
      const x = await s.invoice("50");
      const entryId = await post(db, x.unitId, 7000);
      const refundId = await refund(db, s.customerId, 2000, "2098-08-21");
      expect(await cancel(db, refundId)).toEqual({
        overpay: { side: "receivable", partnerId: s.customerId, amount: 2000, balance: 2000 },
      });
      expect((await entryRow(db, entryId)).cancelled).toBe(false);
      expect((await entryRow(db, refundId)).cancelled).toBe(true);
      expect(await readPartnerBalance(db, s.customerId, "receivable")).toBe(2000);
    });
  });

  test("S24: 充当なしの 4,000 から 1,500 を返金し、返金を取り消すと未充当 4,000", async () => {
    await withRollback(async (db) => {
      const partnerId = await seedPartner(db, { isSupplier: false, isCustomer: true });
      await seedCash(db, { side: "receivable", partnerId, amount: 4000, entryDate: "2098-08-01" });
      const refundId = await refund(db, partnerId, 1500, "2098-08-10");
      expect(await readPartnerBalance(db, partnerId, "receivable")).toBe(2500);
      await cancel(db, refundId);
      expect(await readPartnerBalance(db, partnerId, "receivable")).toBe(4000);
    });
  });

  test("二重の取消は「すでに取り消されています。」", async () => {
    await withRollback(async (db) => {
      const s = await seedInvoices(db, "2098");
      const x = await s.invoice("10");
      const entryId = await post(db, x.unitId, 1000);
      await cancel(db, entryId);
      await expect(cancel(db, entryId)).rejects.toMatchObject({
        code: "rule_violation",
        message: CASH_MESSAGES.alreadyCancelled,
      });
    });
  });

  test("BalTests:749 の形: 清算重量を未確定に戻して充当が全部外れた支払の出金を取り消しても止まらず、支払の状態は変わらない", async () => {
    await withRollback(async (db) => {
      const c = await seedCategory(db, { pricingMode: "weight_settlement" });
      const partnerId = await seedPartner(db);
      const form = (quantity: string, version: number | null = null, id: string | null = null) =>
        purchaseForm({
          categoryId: c.categoryId,
          partnerId,
          purchaseDate: "2098-01-10",
          id,
          version,
          lines: [
            lineForm({
              specId: c.specId,
              pricingMode: "weight_settlement",
              quantity,
              grossQuantity: "40",
              unitPrice: "100",
              unitPriceTaxMode: "inclusive",
            }),
          ],
        });
      const p = await savePurchase(USER, form("32"), db);
      const u = await saveSettlementUnit(
        USER,
        settlementForm({ side: "payable", partnerId, documentIds: [p.id], issueDate: "2098-01-31" }),
        db,
      );
      const { entryId } = await seedCash(db, {
        side: "payable",
        partnerId,
        amount: 3200,
        entryDate: "2098-02-01",
        unitId: u.id,
      });
      await runInTransaction(db, USER, async (tx) =>
        writeSettlementState(tx, await lockSettlementScope(tx, [u.id], { component: false }), u.id),
      );
      await savePurchase(USER, form("", 1, p.id), db);
      const before = await unitRow(db, u.id);
      expect(before).toMatchObject({ allocatedTotal: 0, hasBeenFullySettled: false });

      expect(await cancel(db, entryId)).toEqual({ overpay: null });
      expect(await unitRow(db, u.id)).toEqual(before);
      expect(await readPartnerBalance(db, partnerId, "payable")).toBe(0);
    });
  });

  // 画面（?entry=）を開いた後に増えたもの（Review Focus 2）
  test("画面が見ていない充当先がある（開いた後に未充当を別の請求へ充当）: 衝突で止まり、何も書かない", async () => {
    await withRollback(async (db) => {
      const s = await seedInvoices(db, "2098");
      const a = await s.invoice("10");
      const entryId = await post(db, a.unitId, 3000);
      const seen = await seenOf(db, entryId);
      const b = await s.invoice("20");
      await applyPartnerBalance(
        USER,
        ApplyPartnerBalanceInput.parse({
          unitId: b.unitId,
          side: "receivable",
          amount: 500,
          allocationDate: "2098-09-05",
        }),
        db,
      );
      const before = await liveAllocationCount(db);
      await expect(cancel(db, entryId, [], seen)).rejects.toMatchObject({
        code: "conflict",
        message: CONFLICT_MESSAGE,
      });
      expect((await entryRow(db, entryId)).cancelled).toBe(false);
      expect(await liveAllocationCount(db)).toBe(before);
      expect(await unitRow(db, b.unitId)).toMatchObject({ allocatedTotal: 500 });
    });
  });

  test("画面が見ていない関連の返金がある（開いた後に返金）: 返すかを聞いていないので衝突で止まり、何も書かない", async () => {
    await withRollback(async (db) => {
      const s = await seedInvoices(db, "2098");
      const x = await s.invoice("10");
      const entryId = await post(db, x.unitId, 3000);
      const seen = await seenOf(db, entryId);
      const refundId = await refund(db, s.customerId, 500, "2098-08-21");
      await expect(cancel(db, entryId, [refundId], seen)).rejects.toMatchObject({ code: "conflict" });
      expect((await entryRow(db, entryId)).cancelled).toBe(false);
      expect((await entryRow(db, refundId)).cancelled).toBe(false);
    });
  });

  test("画面が見たものが減っているだけ（開いた後に関連の返金が取り消された）なら通る", async () => {
    await withRollback(async (db) => {
      const x = await overpaidAndRefunded(db);
      const seen = await seenOf(db, x.entryId);
      expect(seen.seenRefundIds).toEqual([x.refundId]);
      await cancel(db, x.refundId);
      await cancel(db, x.entryId, [x.refundId], seen);
      expect((await entryRow(db, x.entryId)).cancelled).toBe(true);
    });
  });

  test("§7.5: 入金 8,000 で R の上限 2,000 に切られた相殺 R–P（P 4,000）は、入金の取消で 4,000 に増える。R の対象額 6,000・残額 6,000、P は対象額 0 で決済済み、両方に reclosed", async () => {
    await withRollback(async (db) => {
      const s = await seedOffsetParties(db);
      const R = await s.receivable("100");
      const P = await s.payable("40");
      const entryId = await post(db, R, 8000);
      await selectOffsets(
        USER,
        SelectOffsetsInput.parse({
          unitId: R,
          side: "receivable",
          version: 1,
          picked: [P],
          memo: null,
          seenOffsetIds: [],
        }),
        "2098-03-01",
        db,
      );
      const [o] = await db.select({ id: offsets.id }).from(offsets).where(eq(offsets.receivableUnitId, R));
      const amountOf = async () =>
        (await db.select().from(offsetAmounts).where(eq(offsetAmounts.offsetId, o.id)))[0].amount;
      expect(await amountOf()).toBe(2000);
      const [rBefore, pBefore] = [await unitRow(db, R), await unitRow(db, P)];

      expect(await cancel(db, entryId)).toEqual({ overpay: null });

      expect(await amountOf()).toBe(4000);
      expect(await unitRow(db, R)).toMatchObject({
        version: rBefore.version + 1,
        offsetAmount: 4000,
        targetAmount: 6000,
        allocatedTotal: 0,
        difference: 6000,
        cashProgress: "unpaid",
      });
      expect(await unitRow(db, P)).toMatchObject({
        version: pBefore.version + 1,
        offsetAmount: 4000,
        targetAmount: 0,
        cashProgress: "paid",
      });
      for (const id of [R, P]) {
        const versions = await db
          .select({ change: settlementUnitVersions.change })
          .from(settlementUnitVersions)
          .where(eq(settlementUnitVersions.unitId, id))
          .orderBy(asc(settlementUnitVersions.version));
        expect(versions.at(-1)!.change).toBe("reclosed");
      }
    });
  });

  test("取消で相殺が増えて対象額 0 になった充当先は paid でも決済済みの旗を下ろす（WinUI は RecalculateUnit の後に ClearSettledFlagIfNoCash）。相殺を取り消すと未入金・要精算なし", async () => {
    await withRollback(async (db) => {
      const s = await seedOffsetParties(db);
      const R = await s.receivable("100");
      const P = await s.payable("100");
      const entryId = await post(db, R, 6000);
      await selectOffsets(
        USER,
        SelectOffsetsInput.parse({
          unitId: R,
          side: "receivable",
          version: 1,
          picked: [P],
          memo: null,
          seenOffsetIds: [],
        }),
        "2098-03-01",
        db,
      );
      expect(await unitRow(db, R)).toMatchObject({
        offsetAmount: 4000,
        cashProgress: "paid",
        hasBeenFullySettled: true,
      });

      await cancel(db, entryId);
      expect(await unitRow(db, R)).toMatchObject({
        offsetAmount: 10000,
        targetAmount: 0,
        cashProgress: "paid",
        needsSettlement: false,
        hasBeenFullySettled: false,
      });

      const [o] = await db.select({ id: offsets.id }).from(offsets).where(eq(offsets.receivableUnitId, R));
      await cancelOffset(
        USER,
        CancelOffsetInput.parse({
          offsetId: o.id,
          unitId: R,
          side: "receivable",
          version: (await unitRow(db, R)).version,
        }),
        db,
      );
      expect(await unitRow(db, R)).toMatchObject({
        targetAmount: 10000,
        cashProgress: "unpaid",
        needsSettlement: false,
        hasBeenFullySettled: false,
      });
    });
  });

  test("A（10,000）に入金 3,000、残り 7,000 を B へ繰越 → 入金を取り消す → A は差額 3,000・未入金・旗を下ろし要精算なし、繰越は生きたまま、A はもう繰越の候補でない（WinUI SettlementBalanceService.cs:1216-1223）", async () => {
    await withRollback(async (db) => {
      const s = await seedOffsetParties(db);
      const A = await s.receivable("100", { issueDate: "2098-07-31" });
      const B = await s.receivable("10", { issueDate: "2098-08-31" });
      const D = await s.receivable("10", { issueDate: "2098-08-31" });
      const carry = async (to: string) =>
        importCarryovers(
          USER,
          ImportCarryoversInput.parse({
            unitId: to,
            side: "receivable",
            version: (await unitRow(db, to)).version,
            fromUnitIds: [A],
          }),
          "2098-09-10",
          db,
        );
      const entryId = await post(db, A, 3000);
      await carry(B);
      expect(await unitRow(db, A)).toMatchObject({ difference: 0, cashProgress: "paid", hasBeenFullySettled: true });

      await cancel(db, entryId);

      expect(await unitRow(db, A)).toMatchObject({
        carryoverAmount: -7000,
        targetAmount: 3000,
        difference: 3000,
        cashProgress: "unpaid",
        hasBeenFullySettled: false,
        needsSettlement: false,
      });
      const live = await db
        .select({ toUnitId: carryovers.toUnitId })
        .from(carryovers)
        .where(and(eq(carryovers.fromUnitId, A), eq(carryovers.cancelled, false)));
      expect(live).toEqual([{ toUnitId: B }]);
      await expect(carry(D)).rejects.toMatchObject({ message: CARRYOVER_COPY.notCandidate });
    });
  });
});
