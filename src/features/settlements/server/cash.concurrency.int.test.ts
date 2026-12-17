// 責務: 入金の登録・未充当の充当・返金・取消・販売の改訂が別の接続で同時に走っても、充当＋返金充当が対象額・入金額を超えず、
//       取消が知らない充当や返金を黙って外さないことを実 Postgres で確かめる（設計 §5.4）。
// 2 つの接続はコミットしたデータしか見ないので、種はコミットし、最後に消す（入出金・版の表は追記だけなので、消すときだけトリガーを止める）。
// 日付は他のテストが使わない 2099 年。コミットした採番が残ると他のテストの -001 が崩れるので、2099 年の採番の行も消す
import { and, eq, inArray, like, sql } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";

import { savePurchase } from "@/features/purchases";
import { createDb, type Db } from "@/platform/db/client";
import { CONFLICT_MESSAGE } from "@/platform/errors";
import {
  cashAllocations,
  cashEntries,
  cashEntryBalances,
  cashRefundAllocations,
  itemCategories,
  items,
  numberSequences,
  offsetAmounts,
  offsetGenerations,
  offsets,
  partners,
  purchaseDocuments,
  purchaseDocumentVersions,
  purchaseLines,
  salesDocuments,
  salesDocumentVersions,
  salesLineAllocations,
  salesLines,
  settlementUnits,
  settlementUnitVersions,
  specs,
  units,
} from "@/platform/db/schema";
import { lineForm, purchaseForm, USER } from "@/testing/purchase-fixtures";
import { seedCash, seedInvoices, seedOffsetParties, seenOf, settlementForm } from "@/testing/settlement-fixtures";
import { testDatabaseUrl } from "@/testing/test-database";

import {
  ApplyPartnerBalanceInput,
  CancelCashEntryInput,
  CASH_MESSAGES,
  PostCashInput,
  RefundPartnerBalanceInput,
  ReplaceCashEntryInput,
} from "../rules/cash";
import { SelectOffsetsInput } from "../rules/offsets";
import { SettlePartnerInput } from "../rules/settle-partner";
import { applyPartnerBalance } from "./apply-partner-balance";
import { cancelCashEntry } from "./cancel-cash-entry";
import { readPartnerBalance } from "./cash-state";
import { postCash } from "./post-cash";
import { refundPartnerBalance } from "./refund-partner-balance";
import { replaceCashEntry } from "./replace-cash-entry";
import { saveSettlementUnit } from "./save-settlement-unit";
import { selectOffsets } from "./select-offsets";
import { settlePartner } from "./settle-partner";

const url = testDatabaseUrl();
const seed = createDb(url);
const a = createDb(url);
const b = createDb(url);
const holder = createDb(url);
const created = {
  categories: [] as { categoryId: string; unitId: string; specId: string }[],
  partners: [] as string[],
};

const settle = <T>(p: Promise<T>) =>
  p.then(
    (value) => ({ ok: true as const, value }),
    (error: unknown) => ({ ok: false as const, error: error as Error }),
  );

/** ロックを待っている接続が n 個になるまで待つ */
async function waitForWaiters(n: number) {
  for (let i = 0; i < 500; i++) {
    const [{ count }] = await seed.execute<{ count: number }>(
      sql`SELECT count(*)::int AS count FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`,
    );
    if (count >= n) return;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error(`ロックを待つ接続が ${n} 個にならない`);
}

/** 行を別の接続で for update で押さえたまま first・second の順に走らせ、2 つとも待ってから離す（待つ順にロックが渡る） */
async function race<T, U>(lock: (tx: Db) => Promise<unknown>, first: () => Promise<T>, second: () => Promise<U>) {
  let release!: () => void;
  const released = new Promise<void>((r) => (release = r));
  let locked!: () => void;
  const isLocked = new Promise<void>((r) => (locked = r));
  const hold = holder.transaction(async (tx) => {
    await lock(tx);
    locked();
    await released;
  });
  await isLocked;
  // 待ちの確かめで落ちてもロックを離す（離さないと hold が残り、後のテストが止まる）
  const [p1, p2] = await (async () => {
    const p1 = settle(first());
    await waitForWaiters(1);
    const p2 = settle(second());
    await waitForWaiters(2);
    return [p1, p2] as const;
  })().finally(async () => {
    release();
    await hold;
  });
  return [await p1, await p2] as const;
}

const lockUnit = (id: string) => (tx: Db) =>
  tx.select({ id: settlementUnits.id }).from(settlementUnits).where(eq(settlementUnits.id, id)).for("no key update");
const lockEntry = (id: string) => (tx: Db) =>
  tx.select({ id: cashEntries.id }).from(cashEntries).where(eq(cashEntries.id, id)).for("update");

async function seedCustomer() {
  const s = await seedInvoices(seed, "2099");
  created.categories.push(s);
  created.partners.push(s.customerId, s.supplierId);
  return s;
}
const post = (db: Db, unitId: string, amount: number) =>
  postCash(USER, PostCashInput.parse({ unitId, side: "receivable", amount, entryDate: "2099-02-01" }), db);
const apply = (db: Db, unitId: string, amount: number) =>
  applyPartnerBalance(
    USER,
    ApplyPartnerBalanceInput.parse({ unitId, side: "receivable", amount, allocationDate: "2099-02-10" }),
    db,
  );
const refund = (db: Db, partnerId: string, amount: number) =>
  refundPartnerBalance(
    USER,
    RefundPartnerBalanceInput.parse({ partnerId, side: "receivable", amount, refundDate: "2099-02-10" }),
    db,
  );
// seen は呼んだ時点（相手はロック待ちでまだコミットしていない）に画面が見るもの
const cancel = async (db: Db, entryId: string) =>
  cancelCashEntry(
    USER,
    CancelCashEntryInput.parse({ entryId, cancelRefundIds: [], ...(await seenOf(db, entryId)) }),
    db,
  );
const replace = async (db: Db, entryId: string, amount: number) =>
  replaceCashEntry(
    USER,
    ReplaceCashEntryInput.parse({
      entryId,
      side: "receivable",
      amount,
      entryDate: "2099-02-01",
      cancelRefundIds: [],
      ...(await seenOf(db, entryId)),
    }),
    db,
  );
/** その入金の取り消していない 請求充当 ＋ 原資としての返金充当 */
const usedOf = async (entryId: string) =>
  (await liveSum(eq(cashAllocations.cashEntryId, entryId))) +
  (
    await seed
      .select()
      .from(cashRefundAllocations)
      .where(and(eq(cashRefundAllocations.sourceEntryId, entryId), eq(cashRefundAllocations.cancelled, false)))
  ).reduce((sum, r) => sum + r.amount, 0);
const balancesOf = (partnerId: string) =>
  seed.select().from(cashEntryBalances).where(eq(cashEntryBalances.partnerId, partnerId));
const entryIdsOf = async (partnerId: string) =>
  (await seed.select({ id: cashEntries.id }).from(cashEntries).where(eq(cashEntries.partnerId, partnerId))).map(
    (e) => e.id,
  );
const message = (r: { ok: boolean; error?: Error }) => (r.ok ? null : r.error?.message);
const unitRow = async (id: string) => (await seed.select().from(settlementUnits).where(eq(settlementUnits.id, id)))[0];
const liveSum = async (where: ReturnType<typeof eq>) =>
  (
    await seed
      .select()
      .from(cashAllocations)
      .where(and(where, eq(cashAllocations.cancelled, false)))
  ).reduce((sum, r) => sum + r.amount, 0);

afterAll(async () => {
  try {
    await seed.transaction(async (tx) => {
      await tx.execute(sql`SET LOCAL session_replication_role = replica`);
      if (created.partners.length > 0) {
        const offsetIds = (
          await tx.select({ id: offsets.id }).from(offsets).where(inArray(offsets.partnerId, created.partners))
        ).map((r) => r.id);
        if (offsetIds.length > 0) {
          await tx.delete(offsetGenerations).where(inArray(offsetGenerations.offsetId, offsetIds));
          await tx.delete(offsets).where(inArray(offsets.id, offsetIds));
        }
        const entryIds = (
          await tx
            .select({ id: cashEntries.id })
            .from(cashEntries)
            .where(inArray(cashEntries.partnerId, created.partners))
        ).map((r) => r.id);
        if (entryIds.length > 0) {
          await tx.delete(cashRefundAllocations).where(inArray(cashRefundAllocations.sourceEntryId, entryIds));
          await tx.delete(cashAllocations).where(inArray(cashAllocations.cashEntryId, entryIds));
          await tx.delete(cashEntries).where(inArray(cashEntries.id, entryIds));
        }
        const salesIds = (
          await tx
            .select({ id: salesDocuments.id })
            .from(salesDocuments)
            .where(inArray(salesDocuments.customerId, created.partners))
        ).map((r) => r.id);
        if (salesIds.length > 0) {
          const lineIds = (
            await tx.select({ id: salesLines.id }).from(salesLines).where(inArray(salesLines.documentId, salesIds))
          ).map((r) => r.id);
          if (lineIds.length > 0)
            await tx.delete(salesLineAllocations).where(inArray(salesLineAllocations.salesLineId, lineIds));
          await tx.delete(salesLines).where(inArray(salesLines.documentId, salesIds));
          await tx.delete(salesDocumentVersions).where(inArray(salesDocumentVersions.documentId, salesIds));
          await tx.delete(salesDocuments).where(inArray(salesDocuments.id, salesIds));
        }
        const purchaseIds = (
          await tx
            .select({ id: purchaseDocuments.id })
            .from(purchaseDocuments)
            .where(inArray(purchaseDocuments.partnerId, created.partners))
        ).map((r) => r.id);
        if (purchaseIds.length > 0) {
          await tx.delete(purchaseLines).where(inArray(purchaseLines.documentId, purchaseIds));
          await tx.delete(purchaseDocumentVersions).where(inArray(purchaseDocumentVersions.documentId, purchaseIds));
          await tx.delete(purchaseDocuments).where(inArray(purchaseDocuments.id, purchaseIds));
        }
        const unitIds = (
          await tx
            .select({ id: settlementUnits.id })
            .from(settlementUnits)
            .where(inArray(settlementUnits.partnerId, created.partners))
        ).map((r) => r.id);
        if (unitIds.length > 0) {
          await tx.delete(cashAllocations).where(inArray(cashAllocations.settlementUnitId, unitIds));
          await tx.delete(settlementUnitVersions).where(inArray(settlementUnitVersions.unitId, unitIds));
          await tx.delete(settlementUnits).where(inArray(settlementUnits.id, unitIds));
        }
      }
      const categoryIds = created.categories.map((c) => c.categoryId);
      if (categoryIds.length > 0) {
        await tx.delete(specs).where(
          inArray(
            specs.id,
            created.categories.map((c) => c.specId),
          ),
        );
        await tx.delete(items).where(inArray(items.categoryId, categoryIds));
        await tx.delete(units).where(
          inArray(
            units.id,
            created.categories.map((c) => c.unitId),
          ),
        );
        await tx.delete(itemCategories).where(inArray(itemCategories.id, categoryIds));
      }
      if (created.partners.length > 0) await tx.delete(partners).where(inArray(partners.id, created.partners));
      await tx.delete(numberSequences).where(like(numberSequences.period, "2099%"));
    });
  } finally {
    await Promise.all([seed, a, b, holder].map((db) => db.$client.end()));
  }
});

describe("入出金の同時の操作（設計 §5.4）", () => {
  it("同じ 5,000 の請求に 4,000 の入金を 2 つ同時: 充当の合計は 5,000、入金の行は 2 つ、未充当 3,000", async () => {
    const s = await seedCustomer();
    const { unitId } = await s.invoice("50");
    const [r1, r2] = await race(
      lockUnit(unitId),
      () => post(a, unitId, 4000),
      () => post(b, unitId, 4000),
    );
    expect([r1.ok, r2.ok]).toEqual([true, true]);
    expect(r2.ok && r2.value).toEqual({
      overpay: { side: "receivable", partnerId: s.customerId, amount: 3000, balance: 3000 },
    });
    expect(await liveSum(eq(cashAllocations.settlementUnitId, unitId))).toBe(5000);
    expect(await seed.select().from(cashEntries).where(eq(cashEntries.partnerId, s.customerId))).toHaveLength(2);
    expect(await unitRow(unitId)).toMatchObject({ allocatedTotal: 5000, difference: 0, cashProgress: "paid" });
    expect(await readPartnerBalance(seed, s.customerId, "receivable")).toBe(3000);
  });

  it("未充当 1,000 の入金 1 つを 2 つの請求に同時に充当: 片方だけ通り、もう片方は未充当を超える文言。入金の充当は 1,000", async () => {
    const s = await seedCustomer();
    const { entryId } = await seedCash(seed, {
      side: "receivable",
      partnerId: s.customerId,
      amount: 1000,
      entryDate: "2099-02-01",
    });
    const u1 = await s.invoice("10");
    const u2 = await s.invoice("10");
    const [r1, r2] = await race(
      lockEntry(entryId),
      () => apply(a, u1.unitId, 1000),
      () => apply(b, u2.unitId, 1000),
    );
    expect(r1.ok).toBe(true);
    expect(r2.ok ? null : r2.error.message).toBe(CASH_MESSAGES.overBalance);
    expect(await liveSum(eq(cashAllocations.cashEntryId, entryId))).toBe(1000);
    expect(await unitRow(u2.unitId)).toMatchObject({ allocatedTotal: 0, cashProgress: "unpaid" });
  });

  it("入金の無い取引先: 充当がロックの文を終えた後に入金ができ、別の充当がそれをロックしたとき、先の充当はロックしていない入金を使わない（入金の充当は入金額まで）", async () => {
    const s = await seedCustomer();
    const u1 = await s.invoice("10");
    const u2 = await s.invoice("10");
    // 未充当の読み取り（ビューが返金充当の表を読む）で 2 つの充当を止める。入金のロックの文は表のロックに触れないので先に終わる
    let release!: () => void;
    const released = new Promise<void>((r) => (release = r));
    let locked!: () => void;
    const isLocked = new Promise<void>((r) => (locked = r));
    const hold = holder.transaction(async (tx) => {
      await tx.execute(sql`LOCK TABLE cash_refund_allocations IN ACCESS EXCLUSIVE MODE`);
      locked();
      await released;
    });
    await isLocked;
    // 待ちの確かめで落ちても表のロックを離す
    const { first, second, entryId } = await (async () => {
      const first = settle(apply(a, u1.unitId, 1000)); // 入金のロックは 0 行
      await waitForWaiters(1);
      // 別の請求の過入金がコミットされた形（請求に充てていない入金 1,000）
      const { entryId } = await seedCash(seed, {
        side: "receivable",
        partnerId: s.customerId,
        amount: 1000,
        entryDate: "2099-02-01",
      });
      const second = settle(apply(b, u2.unitId, 1000)); // この入金をロックする
      await waitForWaiters(2);
      return { first, second, entryId };
    })().finally(async () => {
      release();
      await hold;
    });
    const [r1, r2] = [await first, await second];

    expect(r1.ok ? null : r1.error.message).toBe(CASH_MESSAGES.overBalance);
    expect(r2.ok).toBe(true);
    expect(await liveSum(eq(cashAllocations.cashEntryId, entryId))).toBe(1000);
  });

  for (const cashFirst of [true, false]) {
    it(`入金 4,500 と販売の 5,000 → 4,000 の減額を同時（${cashFirst ? "入金" : "販売"}が先）: どちらの順でも充当 4,000・差額 0・未充当 500`, async () => {
      const s = await seedCustomer();
      const x = await s.invoice("50");
      const cash = (): Promise<unknown> => post(a, x.unitId, 4500);
      const edit = (): Promise<unknown> => x.edit("40", b);
      const [r1, r2] = await race(lockUnit(x.unitId), cashFirst ? cash : edit, cashFirst ? edit : cash);
      expect([r1.ok, r2.ok]).toEqual([true, true]);
      expect(await unitRow(x.unitId)).toMatchObject({
        targetAmount: 4000,
        allocatedTotal: 4000,
        difference: 0,
        cashProgress: "paid",
      });
      expect(await liveSum(eq(cashAllocations.settlementUnitId, x.unitId))).toBe(4000);
      expect(await readPartnerBalance(seed, s.customerId, "receivable")).toBe(500);
    });
  }

  // ---- 3b: 返金・取消（Task 2）----

  /** 未充当 1,000 の入金 1 つ（請求に入れない） */
  async function looseEntry() {
    const s = await seedCustomer();
    const { entryId } = await seedCash(seed, {
      side: "receivable",
      partnerId: s.customerId,
      amount: 1000,
      entryDate: "2099-02-01",
    });
    return { s, entryId };
  }
  /** 請求（数量 × 100 円）に入金を登録し、その入金の id */
  async function postedEntry(quantity: string, amount: number) {
    const s = await seedCustomer();
    const x = await s.invoice(quantity);
    await post(seed, x.unitId, amount);
    const [entryId] = await entryIdsOf(s.customerId);
    return { s, x, entryId };
  }

  for (const refundFirst of [true, false]) {
    it(`未充当 1,000 の入金に返金と充当を同時（${refundFirst ? "返金" : "充当"}が先）: 先の方だけ通り、入金の請求充当＋返金充当は 1,000`, async () => {
      const { s, entryId } = await looseEntry();
      const u = await s.invoice("10");
      const doRefund = (): Promise<unknown> => refund(a, s.customerId, 1000);
      const doApply = (): Promise<unknown> => apply(b, u.unitId, 1000);
      const [r1, r2] = await race(
        lockEntry(entryId),
        refundFirst ? doRefund : doApply,
        refundFirst ? doApply : doRefund,
      );
      expect(r1.ok).toBe(true);
      expect(message(r2)).toBe(refundFirst ? CASH_MESSAGES.overBalance : CASH_MESSAGES.refundOverBalance);
      expect(await usedOf(entryId)).toBe(1000);
    });
  }

  it("未充当 1,000 の入金に返金を 2 つ同時: 片方だけ通り、返金充当は 1,000", async () => {
    const { s, entryId } = await looseEntry();
    const [r1, r2] = await race(
      lockEntry(entryId),
      () => refund(a, s.customerId, 1000),
      () => refund(b, s.customerId, 1000),
    );
    expect(r1.ok).toBe(true);
    expect(message(r2)).toBe(CASH_MESSAGES.refundOverBalance);
    expect(await usedOf(entryId)).toBe(1000);
  });

  it("入金の無い取引先: 返金がロックの文を終えた後に入金ができ、充当がそれをロックしたとき、返金はロックしていない入金を使わない", async () => {
    const s = await seedCustomer();
    const u = await s.invoice("10");
    let release!: () => void;
    const released = new Promise<void>((r) => (release = r));
    let locked!: () => void;
    const isLocked = new Promise<void>((r) => (locked = r));
    const hold = holder.transaction(async (tx) => {
      await tx.execute(sql`LOCK TABLE cash_refund_allocations IN ACCESS EXCLUSIVE MODE`);
      locked();
      await released;
    });
    await isLocked;
    const { first, second, entryId } = await (async () => {
      const first = settle(refund(a, s.customerId, 1000)); // 入金のロックは 0 行
      await waitForWaiters(1);
      const { entryId } = await seedCash(seed, {
        side: "receivable",
        partnerId: s.customerId,
        amount: 1000,
        entryDate: "2099-02-01",
      });
      const second = settle(apply(b, u.unitId, 1000)); // この入金をロックする
      await waitForWaiters(2);
      return { first, second, entryId };
    })().finally(async () => {
      release();
      await hold;
    });
    const [r1, r2] = [await first, await second];

    expect(message(r1)).toBe(CASH_MESSAGES.refundOverBalance);
    expect(r2.ok).toBe(true);
    expect(await usedOf(entryId)).toBe(1000);
  });

  for (const cancelFirst of [true, false]) {
    it(`入金 3,000（請求 U1 に 1,000・未充当 2,000）の取消と U2 への充当を同時（${cancelFirst ? "取消" : "充当"}が先）: 後の方が止まり、知らない充当を外さない`, async () => {
      const s = await seedCustomer();
      const u1 = await s.invoice("10");
      const u2 = await s.invoice("20");
      const { entryId } = await seedCash(seed, {
        side: "receivable",
        partnerId: s.customerId,
        amount: 3000,
        entryDate: "2099-02-01",
        unitId: u1.unitId,
        allocated: 1000,
      });
      const doCancel = (): Promise<unknown> => cancel(a, entryId);
      const doApply = (): Promise<unknown> => apply(b, u2.unitId, 2000);
      const [r1, r2] = await race(
        lockEntry(entryId),
        cancelFirst ? doCancel : doApply,
        cancelFirst ? doApply : doCancel,
      );
      expect(r1.ok).toBe(true);
      if (cancelFirst) {
        expect(message(r2)).toBe(CASH_MESSAGES.overBalance);
        expect(await liveSum(eq(cashAllocations.cashEntryId, entryId))).toBe(0);
      } else {
        expect(message(r2)).toBe(CONFLICT_MESSAGE);
        expect(await liveSum(eq(cashAllocations.settlementUnitId, u2.unitId))).toBe(2000);
        expect(await unitRow(u2.unitId)).toMatchObject({ allocatedTotal: 2000 });
      }
      expect((await balancesOf(s.customerId)).every((e) => e.unallocatedAmount >= 0)).toBe(true);
    });
  }

  for (const recloseFirst of [true, false]) {
    it(`5,000 の請求に 5,000 の入金の取消と、販売の 5,000 → 4,000 の締め直しを同時（${recloseFirst ? "締め直し" : "取消"}が先）: 取消は締め直しの残す行も外す`, async () => {
      const { x, entryId } = await postedEntry("50", 5000);
      const doCancel = (): Promise<unknown> => cancel(a, entryId);
      const doEdit = (): Promise<unknown> => x.edit("40", b);
      const [r1, r2] = await race(
        lockUnit(x.unitId),
        recloseFirst ? doEdit : doCancel,
        recloseFirst ? doCancel : doEdit,
      );
      expect([r1.ok, r2.ok]).toEqual([true, true]);
      expect(await liveSum(eq(cashAllocations.cashEntryId, entryId))).toBe(0);
      expect(await unitRow(x.unitId)).toMatchObject({
        targetAmount: 4000,
        allocatedTotal: 0,
        cashProgress: "unpaid",
        hasBeenFullySettled: false,
      });
    });
  }

  it("同じ入金を 2 人が同時に取消: 片方だけ通り、後は「すでに取り消されています。」", async () => {
    const { entryId } = await postedEntry("10", 1000);
    const [r1, r2] = await race(
      lockEntry(entryId),
      () => cancel(a, entryId),
      () => cancel(b, entryId),
    );
    expect(r1.ok).toBe(true);
    expect(message(r2)).toBe(CASH_MESSAGES.alreadyCancelled);
  });

  for (const refundFirst of [true, false]) {
    it(`5,000 の請求に 7,000 の入金の取消と 2,000 の返金を同時（${refundFirst ? "返金" : "取消"}が先）: 繋がっていない返金を残さない`, async () => {
      const { s, entryId } = await postedEntry("50", 7000);
      const doCancel = (): Promise<unknown> => cancel(a, entryId);
      const doRefund = (): Promise<unknown> => refund(b, s.customerId, 2000);
      const [r1, r2] = await race(
        lockEntry(entryId),
        refundFirst ? doRefund : doCancel,
        refundFirst ? doCancel : doRefund,
      );
      expect(r1.ok).toBe(true);
      expect(message(r2)).toBe(refundFirst ? CONFLICT_MESSAGE : CASH_MESSAGES.refundOverBalance);
      expect((await balancesOf(s.customerId)).reduce((sum, e) => sum + e.unlinkedRefundAmount, 0)).toBe(0);
    });
  }

  // ---- 3b: 修正（Task 3）----

  for (const replaceFirst of [true, false]) {
    it(`入金 3,000（請求 U1 に 1,000・未充当 2,000）の 1,000 への修正と U2 への充当を同時（${replaceFirst ? "修正" : "充当"}が先）: 後の方が止まり、知らない充当を外さない`, async () => {
      const s = await seedCustomer();
      const u1 = await s.invoice("10");
      const u2 = await s.invoice("20");
      const { entryId } = await seedCash(seed, {
        side: "receivable",
        partnerId: s.customerId,
        amount: 3000,
        entryDate: "2099-02-01",
        unitId: u1.unitId,
        allocated: 1000,
      });
      const doReplace = (): Promise<unknown> => replace(a, entryId, 1000);
      const doApply = (): Promise<unknown> => apply(b, u2.unitId, 2000);
      const [r1, r2] = await race(
        lockEntry(entryId),
        replaceFirst ? doReplace : doApply,
        replaceFirst ? doApply : doReplace,
      );
      expect(r1.ok).toBe(true);
      if (replaceFirst) {
        expect(message(r2)).toBe(CASH_MESSAGES.overBalance);
        expect(await liveSum(eq(cashAllocations.settlementUnitId, u2.unitId))).toBe(0);
        expect(await liveSum(eq(cashAllocations.settlementUnitId, u1.unitId))).toBe(1000);
      } else {
        expect(message(r2)).toBe(CONFLICT_MESSAGE);
        expect((await seed.select().from(cashEntries).where(eq(cashEntries.id, entryId)))[0].cancelled).toBe(false);
        expect(await liveSum(eq(cashAllocations.settlementUnitId, u2.unitId))).toBe(2000);
      }
      expect((await balancesOf(s.customerId)).every((e) => e.unallocatedAmount >= 0)).toBe(true);
    });
  }

  for (const refundFirst of [true, false]) {
    it(`5,000 の請求に 7,000 の入金の 5,000 への修正と 2,000 の返金を同時（${refundFirst ? "返金" : "修正"}が先）: 後の方が止まり、繋がっていない返金を残さない`, async () => {
      const { s, entryId } = await postedEntry("50", 7000);
      const doReplace = (): Promise<unknown> => replace(a, entryId, 5000);
      const doRefund = (): Promise<unknown> => refund(b, s.customerId, 2000);
      const [r1, r2] = await race(
        lockEntry(entryId),
        refundFirst ? doRefund : doReplace,
        refundFirst ? doReplace : doRefund,
      );
      expect(r1.ok).toBe(true);
      expect(message(r2)).toBe(refundFirst ? CONFLICT_MESSAGE : CASH_MESSAGES.refundOverBalance);
      const balances = await balancesOf(s.customerId);
      expect(balances.reduce((sum, e) => sum + e.unlinkedRefundAmount, 0)).toBe(0);
      expect(balances.every((e) => e.unallocatedAmount >= 0)).toBe(true);
    });
  }

  // ---- 4a: 相殺のある入金の取消（Task 7）----

  it("請求 U に入金 E小（5,000 のうち 2,000）と E大（3,000 全部）。返金 1,000 が E小 を待つ間に E大 を取消: どちらも通る（③が E小 → E大 の順に取るので、返金と待ちの輪にならない）", async () => {
    const s = await seedCustomer();
    const { unitId } = await s.invoice("100");
    // 返金（lockPartnerSources）は請求／支払を取らずに入金を ID 昇順で取る。取消が E大 だけを先に取ると、後の lockAllocatedEntries の E小 と輪になる
    const [small, big] = [crypto.randomUUID(), crypto.randomUUID()].sort();
    for (const [id, amount, allocated] of [
      [small, 5000, 2000],
      [big, 3000, 3000],
    ] as const) {
      await seed
        .insert(cashEntries)
        .values({ id, side: "receivable", partnerId: s.customerId, entryDate: "2099-02-01", amount });
      await seed.insert(cashAllocations).values({
        side: "receivable",
        cashEntryId: id,
        settlementUnitId: unitId,
        amount: allocated,
        allocationDate: "2099-02-01",
      });
    }

    const [r1, r2] = await race(
      lockEntry(small),
      () => refund(a, s.customerId, 1000),
      () => cancel(b, big),
    );

    expect([message(r1), message(r2)]).toEqual([null, null]);
    expect((await seed.select().from(cashEntries).where(eq(cashEntries.id, big)))[0].cancelled).toBe(true);
    expect(await unitRow(unitId)).toMatchObject({ allocatedTotal: 2000 });
    const balances = await balancesOf(s.customerId);
    expect(balances.find((e) => e.cashEntryId === small)?.unallocatedAmount).toBe(2000);
    expect(balances.every((e) => e.unallocatedAmount >= 0)).toBe(true);
  });

  // 伝票の保存は、伝票の 2 回目の UPDATE で外部キーを確かめ直し、所属の請求／支払に FOR KEY SHARE を付けてから成分をロックする。
  // 請求／支払の段が FOR UPDATE だと、ID の小さい方を先に取った取消と待ちの輪になる（NO KEY UPDATE にした。settlement-scope.ts）。
  // 輪は取消が先のときだけ起きるので、その順だけを見る
  for (const doc of ["sales", "purchase"] as const)
    for (const editedIsSmaller of [true, false]) {
      const edited = doc === "sales" ? "R" : "P";
      it(`相殺 R–P（R に入金 2,000・P に出金 1,000、相殺 3,000）で、${doc === "sales" ? "R の販売 100 → 90" : "P の仕入 40 → 50"}の保存と${doc === "sales" ? "P の出金" : "R の入金"}の取消を同時（${edited} の ID が${editedIsSmaller ? "小さい" : "大きい"}・取消が先）: どちらも通り、相殺は 4,000`, async () => {
        const s = await seedCustomer();
        await seed.update(partners).set({ isSupplier: true }).where(eq(partners.id, s.customerId));
        const o = await seedOffsetParties(seed, "2099");
        created.categories.push(...o.categories);
        created.partners.push(o.partnerId);
        const x = await s.invoice("100");
        // 保存する側の請求／支払の ID が相手より小さい・大きいを決める
        // ID の順は、伝票の無い支払の id を端（00000000-… か ffffffff-…）に付け替えて決める（外部キーのトリガーを止めて版の行と一緒に）。
        // その支払に仕入 4,000 を入れる
        const pIsLarger = (doc === "sales") === editedIsSmaller;
        const { id: bareId } = await saveSettlementUnit(
          USER,
          settlementForm({ side: "payable", partnerId: s.customerId, issueDate: "2099-01-31" }),
          seed,
        );
        const P = `${pIsLarger ? "ffffffff-ffff-4fff-bfff" : "00000000-0000-4000-8000"}-${crypto.randomUUID().slice(-12)}`;
        await seed.transaction(async (tx) => {
          await tx.execute(sql`SET LOCAL session_replication_role = replica`);
          await tx.update(settlementUnitVersions).set({ unitId: P }).where(eq(settlementUnitVersions.unitId, bareId));
          await tx.update(settlementUnits).set({ id: P }).where(eq(settlementUnits.id, bareId));
        });
        const [c] = o.categories;
        const bought = await savePurchase(
          USER,
          purchaseForm({
            categoryId: c.categoryId,
            partnerId: s.customerId,
            purchaseDate: "2099-01-10",
            lines: [lineForm({ specId: c.specId, quantity: "40", unitPrice: "100", unitPriceTaxMode: "inclusive" })],
          }),
          seed,
        );
        await saveSettlementUnit(
          USER,
          settlementForm({
            side: "payable",
            partnerId: s.customerId,
            id: P,
            version: 1,
            documentIds: [bought.id],
            issueDate: "2099-01-31",
          }),
          seed,
        );
        await post(seed, x.unitId, 2000);
        await postCash(
          USER,
          PostCashInput.parse({ unitId: P, side: "payable", amount: 1000, entryDate: "2099-02-01" }),
          seed,
        );
        const entryOf = async (side: "receivable" | "payable") =>
          (
            await seed
              .select({ id: cashEntries.id })
              .from(cashEntries)
              .where(and(eq(cashEntries.partnerId, s.customerId), eq(cashEntries.side, side)))
          )[0].id;
        await selectOffsets(
          USER,
          SelectOffsetsInput.parse({
            unitId: x.unitId,
            side: "receivable",
            version: 1,
            picked: [P],
            memo: null,
            seenOffsetIds: [],
          }),
          "2098-03-01",
          seed,
        );
        const [offset] = await seed.select({ id: offsets.id }).from(offsets).where(eq(offsets.payableUnitId, P));
        const offsetAmount = async () =>
          (await seed.select().from(offsetAmounts).where(eq(offsetAmounts.offsetId, offset.id)))[0].amount;
        expect(await offsetAmount()).toBe(3000);

        const [purchase] = await seed
          .select({ id: purchaseDocuments.id, lineId: purchaseLines.id })
          .from(purchaseDocuments)
          .innerJoin(purchaseLines, eq(purchaseLines.documentId, purchaseDocuments.id))
          .where(eq(purchaseDocuments.settlementUnitId, P));
        const doEdit = (): Promise<unknown> =>
          doc === "sales"
            ? x.edit("90", b)
            : savePurchase(
                USER,
                purchaseForm({
                  categoryId: c.categoryId,
                  partnerId: s.customerId,
                  id: purchase.id,
                  version: 1,
                  purchaseDate: "2099-01-10",
                  lines: [
                    lineForm({
                      id: purchase.lineId,
                      specId: c.specId,
                      quantity: "50",
                      unitPrice: "100",
                      unitPriceTaxMode: "inclusive",
                    }),
                  ],
                }),
                b,
              );
        const cancelled = await entryOf(doc === "sales" ? "payable" : "receivable");
        const doCancel = (): Promise<unknown> => cancel(a, cancelled);
        const [r1, r2] = await race(lockUnit([x.unitId, P].sort()[0]), doCancel, doEdit);

        expect([message(r1), message(r2)]).toEqual([null, null]);
        expect(await offsetAmount()).toBe(4000);
        if (doc === "sales") {
          expect(await unitRow(x.unitId)).toMatchObject({
            clearingAmount: 9000,
            offsetAmount: 4000,
            targetAmount: 5000,
          });
          expect(await unitRow(P)).toMatchObject({ offsetAmount: 4000, targetAmount: 0 });
        } else {
          expect(await unitRow(x.unitId)).toMatchObject({
            offsetAmount: 4000,
            targetAmount: 6000,
            allocatedTotal: 0,
          });
          expect(await unitRow(P)).toMatchObject({ clearingAmount: 5000, offsetAmount: 4000, targetAmount: 1000 });
        }
        expect((await balancesOf(s.customerId)).every((e) => e.unallocatedAmount >= 0)).toBe(true);
      });
    }

  // ---- 4c: 精算 ----

  const settleUnits = async (db: Db, partnerId: string, receivables: string[], payables: string[], amount: number) => {
    const picked = (ids: string[]) =>
      Promise.all(ids.map(async (id) => ({ id, version: (await unitRow(id)).version })));
    return settlePartner(
      USER,
      SettlePartnerInput.parse({
        partnerId,
        receivables: await picked(receivables),
        payables: await picked(payables),
        amount,
        cashSide: "receivable",
        entryDate: "2099-02-10",
        memo: null,
      }),
      db,
    );
  };

  it("請求 U（10,000）に E大（3,000 全部充当）、同じ取引先に E小（5,000・充当なし）。返金 1,000 が E小 を待つ間に U の精算（入金 1,000）: どちらも通る（精算は E小・E大 を 1 つの文で ID 昇順に取るので、返金と待ちの輪にならない）", async () => {
    const s = await seedCustomer();
    const { unitId } = await s.invoice("100");
    // 精算が E大（U に充当を持つ）を先に取ってから E小 を待つと、E小 を取った返金が E大 を待って輪になる
    const [small, big] = [crypto.randomUUID(), crypto.randomUUID()].sort();
    for (const [id, amount, allocated] of [
      [small, 5000, 0],
      [big, 3000, 3000],
    ] as const) {
      await seed
        .insert(cashEntries)
        .values({ id, side: "receivable", partnerId: s.customerId, entryDate: "2099-02-01", amount });
      if (allocated > 0)
        await seed.insert(cashAllocations).values({
          side: "receivable",
          cashEntryId: id,
          settlementUnitId: unitId,
          amount: allocated,
          allocationDate: "2099-02-01",
        });
    }

    const [r1, r2] = await race(
      lockEntry(small),
      () => refund(a, s.customerId, 1000),
      () => settleUnits(b, s.customerId, [unitId], [], 1000),
    );

    expect([message(r1), message(r2)]).toEqual([null, null]);
    expect(await liveSum(eq(cashAllocations.settlementUnitId, unitId))).toBe(4000);
    const balances = await balancesOf(s.customerId);
    expect(balances.find((e) => e.cashEntryId === small)?.unallocatedAmount).toBe(4000);
    expect(balances.every((e) => e.unallocatedAmount >= 0)).toBe(true);
  });

  it("相殺の相手の支払 P に充当を持つ出金 D を別のトランザクションが押さえている間は、請求 U と P の精算（入金 1,000）は待ち、放した後に 1 人で流したときと同じ結果で通る", async () => {
    const o = await seedOffsetParties(seed, "2099");
    created.categories.push(...o.categories);
    created.partners.push(o.partnerId);
    const U = await o.receivable("100");
    const P = await o.payable("40");
    await postCash(
      USER,
      PostCashInput.parse({ unitId: P, side: "payable", amount: 1000, entryDate: "2099-02-01" }),
      seed,
    );
    const [D] = await seed
      .select({ id: cashEntries.id })
      .from(cashEntries)
      .where(and(eq(cashEntries.partnerId, o.partnerId), eq(cashEntries.side, "payable")));

    let release!: () => void;
    const released = new Promise<void>((r) => (release = r));
    let locked!: () => void;
    const isLocked = new Promise<void>((r) => (locked = r));
    const hold = holder.transaction(async (tx) => {
      await lockEntry(D.id)(tx);
      locked();
      await released;
    });
    await isLocked;
    let done = false;
    const run = (async () => {
      const r = await settle(settleUnits(a, o.partnerId, [U], [P], 1000));
      done = true;
      return r;
    })();
    try {
      await waitForWaiters(1);
      expect(done).toBe(false);
    } finally {
      release();
      await hold;
      // 確かめで落ちても精算を待ってから抜ける（afterAll の片付けと並んで走らせない）
      await run;
    }
    const r = await run;

    expect(message(r)).toBeNull();
    expect(r.ok && r.value).toEqual({
      offsetCount: 1,
      offsetTotal: 3000,
      cash: { side: "receivable", amount: 1000, appliedTotal: 1000 },
      overpay: null,
    });
    const [offset] = await seed.select({ id: offsets.id }).from(offsets).where(eq(offsets.payableUnitId, P));
    expect((await seed.select().from(offsetAmounts).where(eq(offsetAmounts.offsetId, offset.id)))[0].amount).toBe(3000);
    expect(await unitRow(U)).toMatchObject({ offsetAmount: 3000, allocatedTotal: 1000, difference: 6000 });
    expect(await unitRow(P)).toMatchObject({ offsetAmount: 3000, difference: 0, cashProgress: "paid" });
  });

  it("出金 D（D < E）が P と P2 に、入金 E が U2 に充当。D を押さえている間に U2 で P2 を選ぶ相殺と、U と P の精算（入金 1,000）: どちらも通る（精算は E と、成分に充当を持つ D を 1 つの文で ID 昇順に取る）", async () => {
    // 精算が自分の側の E を先に取り、後の書き戻しで D を取ると、D → E と取る相殺と輪になる
    const o = await seedOffsetParties(seed, "2099");
    created.categories.push(...o.categories);
    created.partners.push(o.partnerId);
    const U = await o.receivable("100");
    const P = await o.payable("40");
    const U2 = await o.receivable("50");
    const P2 = await o.payable("30");
    const [D, E] = [crypto.randomUUID(), crypto.randomUUID()].sort();
    for (const [id, side, amount, allocations] of [
      [D, "payable", 2000, [P, P2]],
      [E, "receivable", 1000, [U2]],
    ] as const) {
      await seed.insert(cashEntries).values({ id, side, partnerId: o.partnerId, entryDate: "2099-02-01", amount });
      for (const settlementUnitId of allocations)
        await seed.insert(cashAllocations).values({
          side,
          cashEntryId: id,
          settlementUnitId,
          amount: 1000,
          allocationDate: "2099-02-01",
        });
    }
    const version = (await unitRow(U2)).version;

    const [r1, r2] = await race(
      lockEntry(D),
      () =>
        selectOffsets(
          USER,
          SelectOffsetsInput.parse({
            unitId: U2,
            side: "receivable",
            version,
            picked: [P2],
            memo: null,
            seenOffsetIds: [],
          }),
          "2099-02-10",
          a,
        ),
      () => settleUnits(b, o.partnerId, [U], [P], 1000),
    );

    expect([message(r1), message(r2)]).toEqual([null, null]);
    expect((await seed.select().from(offsets).where(eq(offsets.partnerId, o.partnerId))).length).toBe(2);
    expect((await balancesOf(o.partnerId)).every((e) => e.unallocatedAmount >= 0)).toBe(true);
  });
});
