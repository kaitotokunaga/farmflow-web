// 責務: 入金の登録・未充当の充当・販売の改訂が別の接続で同時に走っても、充当が対象額・入金額を超えないことを実 Postgres で確かめる（設計 §5.4）。
// 2 つの接続はコミットしたデータしか見ないので、種はコミットし、最後に消す（入出金・版の表は追記だけなので、消すときだけトリガーを止める）。
// 日付は他のテストが使わない 2099 年。コミットした採番が残ると他のテストの -001 が崩れるので、2099 年の採番の行も消す
import { and, eq, inArray, like, sql } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";

import { createDb, type Db } from "@/platform/db/client";
import {
  cashAllocations,
  cashEntries,
  itemCategories,
  items,
  numberSequences,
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
import { USER } from "@/testing/purchase-fixtures";
import { seedCash, seedInvoices } from "@/testing/settlement-fixtures";
import { testDatabaseUrl } from "@/testing/test-database";

import { ApplyPartnerBalanceInput, CASH_MESSAGES, PostCashInput } from "../rules/cash";
import { applyPartnerBalance } from "./apply-partner-balance";
import { readPartnerBalance } from "./cash-state";
import { postCash } from "./post-cash";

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
  tx.select({ id: settlementUnits.id }).from(settlementUnits).where(eq(settlementUnits.id, id)).for("update");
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
        const entryIds = (
          await tx
            .select({ id: cashEntries.id })
            .from(cashEntries)
            .where(inArray(cashEntries.partnerId, created.partners))
        ).map((r) => r.id);
        if (entryIds.length > 0) {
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
    expect(r2.ok && r2.value).toEqual({ overpay: { side: "receivable", amount: 3000, balance: 3000 } });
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
});
