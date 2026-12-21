// 責務: 入金／出金の修正（replaceCashEntry。設計 §4.8・§5.3・§5.4、WinUI ReplaceCashEntry）の結合テスト。日付は 2098 年
import { and, eq, lt } from "drizzle-orm";
import { describe, expect, test } from "vitest";

import { savePurchase } from "@/features/purchases";
import type { Db } from "@/platform/db/client";
import {
  cashAllocations,
  cashEntries,
  cashEntryBalances,
  cashRefundAllocations,
  offsetAmounts,
  offsets,
  settlementUnits,
  settlementUnitVersions,
} from "@/platform/db/schema";
import { NOT_FOUND_MESSAGE } from "@/platform/errors";
import { lineForm, purchaseForm, seedCategory, seedPartner, USER } from "@/testing/purchase-fixtures";
import { seedCash, seedInvoices, seedOffsetParties, seenOf, settlementForm } from "@/testing/settlement-fixtures";
import { withRollback } from "@/testing/with-rollback";

import {
  ApplyPartnerBalanceInput,
  CASH_MESSAGES,
  PostCashInput,
  RefundPartnerBalanceInput,
  ReplaceCashEntryInput,
} from "../rules/cash";
import { SelectOffsetsInput } from "../rules/offsets";
import type { Side } from "../rules/settlement-close";
import { defaultSettlementListFilter } from "../rules/settlement-list";
import { applyPartnerBalance } from "./apply-partner-balance";
import { readPartnerBalance } from "./cash-state";
import { postCash } from "./post-cash";
import { refundPartnerBalance } from "./refund-partner-balance";
import { replaceCashEntry } from "./replace-cash-entry";
import { saveSettlementUnit } from "./save-settlement-unit";
import { selectOffsets } from "./select-offsets";
import { listSettlementUnits } from "./settlement-list";

const unitRow = async (db: Db, id: string) =>
  (await db.select().from(settlementUnits).where(eq(settlementUnits.id, id)))[0];
const entryRow = async (db: Db, id: string) => (await db.select().from(cashEntries).where(eq(cashEntries.id, id)))[0];
/** その入金の充当の行（取り消したものも） */
const allocationsOf = (db: Db, entryId: string) =>
  db.select().from(cashAllocations).where(eq(cashAllocations.cashEntryId, entryId));
const liveAllocationsOf = async (db: Db, entryId: string) =>
  (await allocationsOf(db, entryId)).filter((a) => !a.cancelled);
const liveRefundLinks = (db: Db, where: ReturnType<typeof eq>) =>
  db
    .select()
    .from(cashRefundAllocations)
    .where(and(where, eq(cashRefundAllocations.cancelled, false)));
const unallocatedOf = async (db: Db, entryId: string) =>
  (await db.select().from(cashEntryBalances).where(eq(cashEntryBalances.cashEntryId, entryId)))[0].unallocatedAmount;
const versionCount = async (db: Db, unitId: string) =>
  (await db.select().from(settlementUnitVersions).where(eq(settlementUnitVersions.unitId, unitId))).length;

/** seen を渡さなければ、今その入金を開いた画面が見るもの */
const replace = async (
  db: Db,
  entryId: string,
  o: {
    amount: number;
    entryDate: string;
    memo?: string;
    cancelRefundIds?: string[];
    side?: Side;
    seen?: Awaited<ReturnType<typeof seenOf>>;
  },
) =>
  replaceCashEntry(
    USER,
    ReplaceCashEntryInput.parse({
      entryId,
      side: o.side ?? "receivable",
      amount: o.amount,
      entryDate: o.entryDate,
      memo: o.memo,
      cancelRefundIds: o.cancelRefundIds ?? [],
      ...(o.seen ?? (await seenOf(db, entryId))),
    }),
    db,
  );
/** 請求／支払から入金を登録し、その入金の id を返す */
async function post(db: Db, unitId: string, amount: number, entryDate = "2098-08-20", side: Side = "receivable") {
  const { partnerId } = await unitRow(db, unitId);
  const ids = async () =>
    (await db.select({ id: cashEntries.id }).from(cashEntries).where(eq(cashEntries.partnerId, partnerId))).map(
      (e) => e.id,
    );
  const before = await ids();
  await postCash(USER, PostCashInput.parse({ unitId, side, amount, entryDate }), db);
  return (await ids()).filter((id) => !before.includes(id))[0];
}
const refund = async (db: Db, partnerId: string, amount: number, refundDate: string, side: Side = "receivable") => {
  await refundPartnerBalance(USER, RefundPartnerBalanceInput.parse({ partnerId, side, amount, refundDate }), db);
  const [r] = await db
    .select({ id: cashEntries.id })
    .from(cashEntries)
    .where(and(eq(cashEntries.partnerId, partnerId), lt(cashEntries.amount, 0), eq(cashEntries.cancelled, false)));
  return r.id;
};
const apply = (db: Db, unitId: string, amount: number, allocationDate: string) =>
  applyPartnerBalance(USER, ApplyPartnerBalanceInput.parse({ unitId, side: "receivable", amount, allocationDate }), db);

/** 500,000 の請求に 700,000 の入金（未充当 200,000）と 200,000 の返金（08-21。WinUI overpaidReceipt・refund200000） */
async function overpaidAndRefunded(db: Db) {
  const s = await seedInvoices(db, "2098");
  const x = await s.invoice("5000");
  const entryId = await post(db, x.unitId, 700000);
  const balanceBeforeRefund = await readPartnerBalance(db, s.customerId, "receivable");
  const refundId = await refund(db, s.customerId, 200000, "2098-08-21");
  return { ...s, unitId: x.unitId, entryId, refundId, balanceBeforeRefund };
}

describe("replaceCashEntry", () => {
  test("Replace_cash_entry_cancels_original_and_posts_new: 500,000 → 400,000 で元は取消、新しい行は元を指し、請求は差額 100,000・要精算。version と版は変わらない", async () => {
    await withRollback(async (db) => {
      const s = await seedInvoices(db, "2098");
      const x = await s.invoice("5000");
      const entryId = await post(db, x.unitId, 500000);
      const before = await unitRow(db, x.unitId);
      const versions = await versionCount(db, x.unitId);

      const r = await replace(db, entryId, { amount: 400000, entryDate: "2098-08-21", memo: "修正" });
      expect(r.overpay).toBeNull();
      expect(await entryRow(db, entryId)).toMatchObject({ amount: 500000, cancelled: true, cancelledBy: USER });
      expect(await entryRow(db, r.id)).toMatchObject({
        amount: 400000,
        entryDate: "2098-08-21",
        memo: "修正",
        cancelled: false,
        replacesEntryId: entryId,
        partnerId: s.customerId,
        side: "receivable",
      });
      expect(await liveAllocationsOf(db, entryId)).toHaveLength(0);
      expect(await unitRow(db, x.unitId)).toMatchObject({
        difference: 100000,
        allocatedTotal: 400000,
        needsSettlement: true,
        version: before.version,
      });
      expect(await versionCount(db, x.unitId)).toBe(versions);
    });
  });

  test("メモを空にすると元のメモのまま", async () => {
    await withRollback(async (db) => {
      const partnerId = await seedPartner(db, { isSupplier: false, isCustomer: true });
      const [e] = await db
        .insert(cashEntries)
        .values({ side: "receivable", partnerId, entryDate: "2098-08-01", amount: 1000, memo: "元のメモ" })
        .returning({ id: cashEntries.id });
      const r = await replace(db, e.id, { amount: 1200, entryDate: "2098-08-01", memo: "  " });
      expect((await entryRow(db, r.id)).memo).toBe("元のメモ");
    });
  });

  test("S15: 3,000 に 3,000（08-20）を 08-18 に直すと充当日は 08-20 のまま、08-25 に直すと 08-25", async () => {
    await withRollback(async (db) => {
      const s = await seedInvoices(db, "2098");
      const x = await s.invoice("30");
      const entryId = await post(db, x.unitId, 3000);
      const earlier = await replace(db, entryId, { amount: 3000, entryDate: "2098-08-18" });
      expect(await liveAllocationsOf(db, earlier.id)).toMatchObject([{ amount: 3000, allocationDate: "2098-08-20" }]);
      const later = await replace(db, earlier.id, { amount: 3000, entryDate: "2098-08-25" });
      expect(await liveAllocationsOf(db, later.id)).toMatchObject([{ amount: 3000, allocationDate: "2098-08-25" }]);
      expect(await unitRow(db, x.unitId)).toMatchObject({ difference: 0, cashProgress: "paid" });
    });
  });

  test("F-052: 08-20 の入金 300 を同じ日に請求へ → 入金日を 08-15 に直すと、一覧の cashCarryover は 300（付け直しの充当日は 08-20 のまま）", async () => {
    await withRollback(async (db) => {
      const s = await seedInvoices(db, "2098");
      const x = await s.invoice("30");
      const entryId = await post(db, x.unitId, 300);
      const before = await listSettlementUnits(
        "receivable",
        { ...defaultSettlementListFilter("2098-08-25"), from: "2098-01-01", partnerId: s.customerId },
        db,
      );
      expect(before.rows.find((r) => r.id === x.unitId)?.cashCarryover).toBe(0);
      const r = await replace(db, entryId, { amount: 300, entryDate: "2098-08-15" });
      expect(await liveAllocationsOf(db, r.id)).toMatchObject([{ amount: 300, allocationDate: "2098-08-20" }]);
      const after = await listSettlementUnits(
        "receivable",
        { ...defaultSettlementListFilter("2098-08-25"), from: "2098-01-01", partnerId: s.customerId },
        db,
      );
      expect(after.rows.find((row) => row.id === x.unitId)?.cashCarryover).toBe(300);
    });
  });

  test("S19: 日付だけの修正: 元の行は 08-20・3,000 のまま取消、新しい行は新しい日付・3,000", async () => {
    await withRollback(async (db) => {
      const s = await seedInvoices(db, "2098");
      const x = await s.invoice("30");
      const entryId = await post(db, x.unitId, 3000);
      const r = await replace(db, entryId, { amount: 3000, entryDate: "2098-08-22" });
      expect(await entryRow(db, entryId)).toMatchObject({ entryDate: "2098-08-20", amount: 3000, cancelled: true });
      expect(await entryRow(db, r.id)).toMatchObject({ entryDate: "2098-08-22", amount: 3000, cancelled: false });
    });
  });

  test("S17_replace_overpaid_receipt_and_cancel_matching_refund: 700,000 → 500,000 で返していない返金を取り消すと、生きている入金の和 500,000・未充当 0・請求は差額 0・決済済み", async () => {
    await withRollback(async (db) => {
      const x = await overpaidAndRefunded(db);
      expect(x.balanceBeforeRefund).toBe(200000);
      expect(await readPartnerBalance(db, x.customerId, "receivable")).toBe(0);

      const r = await replace(db, x.entryId, {
        amount: 500000,
        entryDate: "2098-08-20",
        memo: "打ち間違い",
        cancelRefundIds: [x.refundId],
      });
      expect(r.overpay).toBeNull();
      expect((await entryRow(db, x.entryId)).cancelled).toBe(true);
      expect((await entryRow(db, x.refundId)).cancelled).toBe(true);
      const live = await db
        .select()
        .from(cashEntries)
        .where(and(eq(cashEntries.partnerId, x.customerId), eq(cashEntries.cancelled, false)));
      expect(live.reduce((sum, e) => sum + e.amount, 0)).toBe(500000);
      expect(await readPartnerBalance(db, x.customerId, "receivable")).toBe(0);
      expect(await unitRow(db, x.unitId)).toMatchObject({ difference: 0, cashProgress: "paid" });
      expect(await liveRefundLinks(db, eq(cashRefundAllocations.refundEntryId, x.refundId))).toHaveLength(0);
    });
  });

  test("S17b: 支払で同じ（5,000 の支払に 7,000・返還 2,000 → 5,000）: 差額 0", async () => {
    await withRollback(async (db) => {
      const c = await seedCategory(db);
      const partnerId = await seedPartner(db);
      const p = await savePurchase(
        USER,
        purchaseForm({
          categoryId: c.categoryId,
          partnerId,
          purchaseDate: "2098-01-10",
          lines: [lineForm({ specId: c.specId, quantity: "50", unitPrice: "100", unitPriceTaxMode: "inclusive" })],
        }),
        db,
      );
      const u = await saveSettlementUnit(
        USER,
        settlementForm({ side: "payable", partnerId, documentIds: [p.id], issueDate: "2098-01-31" }),
        db,
      );
      const entryId = await post(db, u.id, 7000, "2098-08-20", "payable");
      const refundId = await refund(db, partnerId, 2000, "2098-08-21", "payable");

      await replace(db, entryId, {
        amount: 5000,
        entryDate: "2098-08-20",
        side: "payable",
        cancelRefundIds: [refundId],
      });
      expect((await entryRow(db, refundId)).cancelled).toBe(true);
      expect(await unitRow(db, u.id)).toMatchObject({ difference: 0, cashProgress: "paid" });
      expect(await readPartnerBalance(db, partnerId, "payable")).toBe(0);
    });
  });

  test("Replace_does_not_silently_cancel_related_refund: 返金を取り消すと答えなければ 500,000 では不足で止まり、元も返金も生きている", async () => {
    await withRollback(async (db) => {
      const x = await overpaidAndRefunded(db);
      await expect(replace(db, x.entryId, { amount: 500000, entryDate: "2098-08-20" })).rejects.toMatchObject({
        code: "rule_violation",
        message: "入金50万では請求へ50万・返金20万と記録されていて20万足りません",
      });
      expect((await entryRow(db, x.entryId)).cancelled).toBe(false);
      expect((await entryRow(db, x.refundId)).cancelled).toBe(false);
    });
  });

  test("S17_keep_refund_rejects_when_new_receipt_cannot_cover_claim_and_refund: 返金を残して 600,000 は 10 万足りない", async () => {
    await withRollback(async (db) => {
      const x = await overpaidAndRefunded(db);
      await expect(replace(db, x.entryId, { amount: 600000, entryDate: "2098-08-20" })).rejects.toMatchObject({
        code: "rule_violation",
        message: "入金60万では請求へ50万・返金20万と記録されていて10万足りません",
      });
      expect((await entryRow(db, x.entryId)).cancelled).toBe(false);
      expect((await entryRow(db, x.refundId)).cancelled).toBe(false);
    });
  });

  test("残す返金の付け直し: 700,000 → 750,000（聞かない）で返金は生き、新しい行から 200,000 の返金充当・未充当 50,000 を知らせる", async () => {
    await withRollback(async (db) => {
      const x = await overpaidAndRefunded(db);
      const r = await replace(db, x.entryId, { amount: 750000, entryDate: "2098-08-20" });
      expect(r.overpay).toEqual({ side: "receivable", partnerId: x.customerId, amount: 50000, balance: 50000 });
      expect((await entryRow(db, x.refundId)).cancelled).toBe(false);
      expect(await liveRefundLinks(db, eq(cashRefundAllocations.refundEntryId, x.refundId))).toMatchObject([
        { sourceEntryId: r.id, amount: 200000 },
      ]);
      expect(await unallocatedOf(db, r.id)).toBe(50000);
      expect(await unitRow(db, x.unitId)).toMatchObject({ difference: 0, cashProgress: "paid" });
    });
  });

  test("残す返金の返金日（08-21）より後の入金日（08-25）には直せない", async () => {
    await withRollback(async (db) => {
      const x = await overpaidAndRefunded(db);
      await expect(replace(db, x.entryId, { amount: 750000, entryDate: "2098-08-25" })).rejects.toMatchObject({
        code: "rule_violation",
        message: CASH_MESSAGES.refundBeforeEntry,
      });
      expect((await entryRow(db, x.entryId)).cancelled).toBe(false);
    });
  });

  test("複数の原資の返金: 3,000・2,000 から 5,000 の返金 → 3,000 を 4,000 に増額すると、新しい行からの返金充当は 3,000（返金の全額でない）・未充当 1,000", async () => {
    await withRollback(async (db) => {
      const partnerId = await seedPartner(db, { isSupplier: false, isCustomer: true });
      const { entryId: first } = await seedCash(db, {
        side: "receivable",
        partnerId,
        amount: 3000,
        entryDate: "2098-08-01",
      });
      const { entryId: second } = await seedCash(db, {
        side: "receivable",
        partnerId,
        amount: 2000,
        entryDate: "2098-08-02",
      });
      const refundId = await refund(db, partnerId, 5000, "2098-08-10");

      const r = await replace(db, first, { amount: 4000, entryDate: "2098-08-01" });
      expect(r.overpay).toEqual({ side: "receivable", partnerId, amount: 1000, balance: 1000 });
      const links = await liveRefundLinks(db, eq(cashRefundAllocations.refundEntryId, refundId));
      expect(links.reduce((sum, l) => sum + l.amount, 0)).toBe(5000);
      expect(links.find((l) => l.sourceEntryId === r.id)?.amount).toBe(3000);
      expect(links.find((l) => l.sourceEntryId === second)?.amount).toBe(2000);
      expect(await unallocatedOf(db, r.id)).toBe(1000);
    });
  });

  test("S20 の部屋: 1,800 を 1,000 の請求と 800 の請求へ充てた入金を 1,500 に直すと、1 件目 1,000・2 件目 500（一部・要精算）", async () => {
    await withRollback(async (db) => {
      const s = await seedInvoices(db, "2098");
      const u1 = await s.invoice("10");
      const u2 = await s.invoice("8");
      const entryId = await post(db, u1.unitId, 1800);
      await apply(db, u2.unitId, 800, "2098-08-25");
      expect(await unitRow(db, u2.unitId)).toMatchObject({ cashProgress: "paid" });

      const r = await replace(db, entryId, { amount: 1500, entryDate: "2098-08-20" });
      expect(r.overpay).toBeNull();
      expect(await unitRow(db, u1.unitId)).toMatchObject({ allocatedTotal: 1000, cashProgress: "paid" });
      expect(await unitRow(db, u2.unitId)).toMatchObject({
        allocatedTotal: 500,
        cashProgress: "partial",
        needsSettlement: true,
      });
      expect(await unallocatedOf(db, r.id)).toBe(0);
    });
  });

  test("同じ請求に 2 行（未充当から 2,000（09-01）・3,000（09-02））の入金を 4,000 に直すと 2,000・2,000", async () => {
    await withRollback(async (db) => {
      const s = await seedInvoices(db, "2098");
      const x = await s.invoice("50");
      const { entryId } = await seedCash(db, {
        side: "receivable",
        partnerId: s.customerId,
        amount: 5000,
        entryDate: "2098-08-20",
      });
      await apply(db, x.unitId, 2000, "2098-09-01");
      await apply(db, x.unitId, 3000, "2098-09-02");

      const r = await replace(db, entryId, { amount: 4000, entryDate: "2098-08-20" });
      expect(
        (await liveAllocationsOf(db, r.id))
          .map((a) => [a.amount, a.allocationDate])
          .sort((p, q) => String(p[1]).localeCompare(String(q[1]))),
      ).toEqual([
        [2000, "2098-09-01"],
        [2000, "2098-09-02"],
      ]);
      expect(await unitRow(db, x.unitId)).toMatchObject({ allocatedTotal: 4000, difference: 1000 });
    });
  });

  test("部屋は元を取り消して締め直した後の差額: 対象 1,000 に充当 1,000 の A（08-10）と、併用期間の書き込みで超えて入った B（08-20）の 500 → A を直すと付け直しは 500 で、B の充当は残る", async () => {
    await withRollback(async (db) => {
      const s = await seedInvoices(db, "2098");
      const x = await s.invoice("10");
      const a = await post(db, x.unitId, 1000, "2098-08-10");
      // WinUI 版の書き込みで対象額を超えた充当（状態の列は書かない）
      const { entryId: b } = await seedCash(db, {
        side: "receivable",
        partnerId: s.customerId,
        amount: 500,
        entryDate: "2098-08-20",
        unitId: x.unitId,
      });

      const r = await replace(db, a, { amount: 1000, entryDate: "2098-08-10" });
      expect((await allocationsOf(db, r.id)).map((l) => [l.amount, l.cancelled])).toEqual([[500, false]]);
      expect((await liveAllocationsOf(db, b)).map((l) => l.amount)).toEqual([500]);
      expect(await unallocatedOf(db, r.id)).toBe(500);
      expect(r.overpay).toEqual({ side: "receivable", partnerId: s.customerId, amount: 500, balance: 500 });
      expect(await unitRow(db, x.unitId)).toMatchObject({ allocatedTotal: 1000, difference: 0 });
    });
  });

  test("削除済みの請求に生きた充当が残る入金（旧データ）を直すと、その請求には付け直さず、その分は未充当に残る（WinUI は見つからない請求を飛ばす）", async () => {
    await withRollback(async (db) => {
      const s = await seedInvoices(db, "2098");
      const x = await s.invoice("10");
      const { entryId } = await seedCash(db, {
        side: "receivable",
        partnerId: s.customerId,
        amount: 1000,
        entryDate: "2098-08-20",
        unitId: x.unitId,
      });
      await db.update(settlementUnits).set({ voidedAt: new Date() }).where(eq(settlementUnits.id, x.unitId));
      const before = await unitRow(db, x.unitId);

      const r = await replace(db, entryId, { amount: 1000, entryDate: "2098-08-20" });
      expect(await allocationsOf(db, r.id)).toHaveLength(0);
      expect(await unallocatedOf(db, r.id)).toBe(1000);
      expect(await unitRow(db, x.unitId)).toEqual(before);
    });
  });

  test("返金の行の修正: −2,000 → −1,500 は不足の文言で止まる（WinUI どおり）。正の額へは止める（F-061 (1)）。どちらも何も変わらない", async () => {
    await withRollback(async (db) => {
      const partnerId = await seedPartner(db, { isSupplier: false, isCustomer: true });
      const { entryId: source } = await seedCash(db, {
        side: "receivable",
        partnerId,
        amount: 5000,
        entryDate: "2098-08-01",
      });
      const refundId = await refund(db, partnerId, 2000, "2098-08-10");

      await expect(replace(db, refundId, { amount: -1500, entryDate: "2098-08-10" })).rejects.toMatchObject({
        code: "rule_violation",
        message: "入金-1,500円では請求へ0万・返金0万と記録されていて1,500円足りません",
      });
      await expect(replace(db, refundId, { amount: 1000, entryDate: "2098-08-10" })).rejects.toMatchObject({
        code: "rule_violation",
        message: "返金は入金に変えられません。取り消してから登録し直してください。",
      });
      expect((await entryRow(db, refundId)).cancelled).toBe(false);
      expect(await unallocatedOf(db, source)).toBe(3000);
    });
  });

  test("返還の行を正の額へ修正すると止める（F-061 (1)）", async () => {
    await withRollback(async (db) => {
      const partnerId = await seedPartner(db);
      await seedCash(db, { side: "payable", partnerId, amount: 5000, entryDate: "2098-08-01" });
      const refundId = await refund(db, partnerId, 2000, "2098-08-10", "payable");
      await expect(
        replace(db, refundId, { amount: 1000, entryDate: "2098-08-10", side: "payable" }),
      ).rejects.toMatchObject({
        code: "rule_violation",
        message: "返還は出金に変えられません。取り消してから登録し直してください。",
      });
      expect((await entryRow(db, refundId)).cancelled).toBe(false);
    });
  });

  test("取り消した入金は「すでに取り消されています。」、side の違いは「その行は見つかりません」。どちらも何も変わらない", async () => {
    await withRollback(async (db) => {
      const s = await seedInvoices(db, "2098");
      const x = await s.invoice("10");
      const entryId = await post(db, x.unitId, 1000);
      const before = await unitRow(db, x.unitId);
      const versions = await versionCount(db, x.unitId);

      await expect(
        replace(db, entryId, { amount: 800, entryDate: "2098-08-20", side: "payable" }),
      ).rejects.toMatchObject({ message: NOT_FOUND_MESSAGE });
      expect((await entryRow(db, entryId)).cancelled).toBe(false);
      expect(await unitRow(db, x.unitId)).toEqual(before);

      const r = await replace(db, entryId, { amount: 800, entryDate: "2098-08-20" });
      await expect(replace(db, entryId, { amount: 700, entryDate: "2098-08-20" })).rejects.toMatchObject({
        code: "rule_violation",
        message: CASH_MESSAGES.alreadyCancelled,
      });
      expect(await liveAllocationsOf(db, r.id)).toMatchObject([{ amount: 800 }]);
      expect(await unitRow(db, x.unitId)).toMatchObject({ version: before.version });
      expect(await versionCount(db, x.unitId)).toBe(versions);
    });
  });

  test("画面が見ていない充当先がある（開いた後に未充当を別の請求へ充当）: 衝突で止まり、何も書かない（Review Focus 2）", async () => {
    await withRollback(async (db) => {
      const s = await seedInvoices(db, "2098");
      const a = await s.invoice("10");
      const entryId = await post(db, a.unitId, 3000);
      const seen = await seenOf(db, entryId);
      const b = await s.invoice("20");
      await apply(db, b.unitId, 500, "2098-09-05");
      await expect(replace(db, entryId, { amount: 3000, entryDate: "2098-08-22", seen })).rejects.toMatchObject({
        code: "conflict",
      });
      expect((await entryRow(db, entryId)).cancelled).toBe(false);
      expect(await unitRow(db, b.unitId)).toMatchObject({ allocatedTotal: 500 });
    });
  });

  /** 請求 R・支払 P（清算額は数量 × 100 円）。R に入金 cash を登録してから R で P を選ぶ（相殺は R の上限で切られる） */
  async function offsetAfterCash(db: Db, o: { receivable: string; payable: string; cash: number }) {
    const s = await seedOffsetParties(db);
    const R = await s.receivable(o.receivable);
    const P = await s.payable(o.payable);
    const entryId = await post(db, R, o.cash);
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
    const [offset] = await db.select({ id: offsets.id }).from(offsets).where(eq(offsets.receivableUnitId, R));
    const offsetAmount = async () =>
      (await db.select().from(offsetAmounts).where(eq(offsetAmounts.offsetId, offset.id)))[0].amount;
    return { partnerId: s.partnerId, R, P, entryId, offsetAmount };
  }

  test("§4.10: 入金 8,000 で 2,000 に切られた相殺 R–P（R 10,000・P 4,000）。8,000 のまま日付だけ直すと相殺 4,000、付け直し 6,000、未充当 2,000 で知らせ 2,000", async () => {
    await withRollback(async (db) => {
      const x = await offsetAfterCash(db, { receivable: "100", payable: "40", cash: 8000 });
      expect(await x.offsetAmount()).toBe(2000);

      const r = await replace(db, x.entryId, { amount: 8000, entryDate: "2098-08-25" });

      expect(await x.offsetAmount()).toBe(4000);
      expect((await liveAllocationsOf(db, r.id)).map((a) => [a.settlementUnitId, a.amount])).toEqual([[x.R, 6000]]);
      expect(await unallocatedOf(db, r.id)).toBe(2000);
      expect(r.overpay).toEqual({ side: "receivable", partnerId: x.partnerId, amount: 2000, balance: 2000 });
      expect(await unitRow(db, x.R)).toMatchObject({ offsetAmount: 4000, targetAmount: 6000, difference: 0 });
      expect(await unitRow(db, x.P)).toMatchObject({ offsetAmount: 4000, targetAmount: 0, cashProgress: "paid" });
    });
  });

  test("取消で相殺が増えて付け直しの余地が無くなる: P 10,000・R に入金 6,000（相殺は 4,000 に切られる）を 6,000 のまま直すと相殺 10,000、付け直し 0、6,000 が全部未充当で知らせ 6,000", async () => {
    await withRollback(async (db) => {
      const x = await offsetAfterCash(db, { receivable: "100", payable: "100", cash: 6000 });
      expect(await x.offsetAmount()).toBe(4000);

      const r = await replace(db, x.entryId, { amount: 6000, entryDate: "2098-08-25" });

      expect(await x.offsetAmount()).toBe(10000);
      expect(await liveAllocationsOf(db, r.id)).toEqual([]);
      expect(await unallocatedOf(db, r.id)).toBe(6000);
      expect(r.overpay).toMatchObject({ amount: 6000 });
      expect(await unitRow(db, x.R)).toMatchObject({ offsetAmount: 10000, targetAmount: 0, allocatedTotal: 0 });
    });
  });
});
