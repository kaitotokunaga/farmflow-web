// 責務: 状態だけの書き戻し（writeSettlementState）・超過の充当外し・充当と取引先の未充当の読み取りの結合テスト（設計 §4.3・§4.6）。日付は 2098 年
import { eq } from "drizzle-orm";
import { describe, expect, test } from "vitest";

import type { Db } from "@/platform/db/client";
import {
  cashAllocations,
  cashEntries,
  partners,
  roundingRules,
  salesDocuments,
  settlementUnitVersions,
  settlementUnits,
} from "@/platform/db/schema";
import { runInTransaction } from "@/platform/tx/run-in-transaction";
import { insertSale, seedCategory, seedPartner, USER } from "@/testing/purchase-fixtures";
import { seedCash, seedOffsetParties, settlementForm } from "@/testing/settlement-fixtures";
import { withRollback } from "@/testing/with-rollback";

import {
  lockPartnerEntries,
  readLockedSources,
  readPartnerBalance,
  readUnitAllocations,
  writeSettlementState,
} from "./cash-state";
import { saveSettlementUnit } from "./save-settlement-unit";
import { lockSettlementScope } from "./settlement-scope";
import { setDeliveryStatus } from "./set-delivery-status";

const unitRow = async (db: Db, id: string) =>
  (await db.select().from(settlementUnits).where(eq(settlementUnits.id, id)))[0];
const versionCount = async (db: Db, id: string) =>
  (await db.select().from(settlementUnitVersions).where(eq(settlementUnitVersions.unitId, id))).length;
const allocationsOf = (db: Db, unitId: string) =>
  db.select().from(cashAllocations).where(eq(cashAllocations.settlementUnitId, unitId));
const write = (db: Db, unitId: string) =>
  runInTransaction(db, USER, async (tx) =>
    writeSettlementState(tx, await lockSettlementScope(tx, [unitId], { component: false }), unitId),
  );

/** 得意先 1 つと、請求を作る関数（内税の販売 1 件。対象額 = amount） */
async function setup(db: Db) {
  await db.insert(roundingRules).values({ target: "receivable", method: "floor", effectiveFrom: "2098-01-01" });
  const c = await seedCategory(db);
  const customerId = await seedPartner(db, { isSupplier: false, isCustomer: true });
  const invoice = async (amount: number) => {
    const documentNumber = `S-209801-${crypto.randomUUID().slice(0, 8)}`;
    await insertSale(db, { documentNumber, salesDate: "2098-01-05", customerId }, [
      { specId: c.specId, sourcePartnerId: null, quantity: String(amount / 100), unitPriceTaxMode: "inclusive" },
    ]);
    const [sale] = await db
      .select({ id: salesDocuments.id })
      .from(salesDocuments)
      .where(eq(salesDocuments.documentNumber, documentNumber));
    const r = await saveSettlementUnit(
      USER,
      settlementForm({ side: "receivable", partnerId: customerId, documentIds: [sale.id], issueDate: "2098-01-31" }),
      db,
    );
    expect((await unitRow(db, r.id)).targetAmount).toBe(amount);
    return r.id;
  };
  return { customerId, invoice };
}

describe("writeSettlementState", () => {
  test("F-051 (3): 状態の列だけを書き、version・版・交付ステータスは変えない", async () => {
    await withRollback(async (db) => {
      const s = await setup(db);
      const id = await s.invoice(5000);
      await setDeliveryStatus(USER, { id, version: 1, to: "delivered" }, db);
      await seedCash(db, {
        side: "receivable",
        partnerId: s.customerId,
        amount: 3000,
        entryDate: "2098-02-01",
        unitId: id,
      });
      const before = await unitRow(db, id);
      const versions = await versionCount(db, id);
      expect(await write(db, id)).toEqual({ overpay: null });
      expect(await unitRow(db, id)).toMatchObject({
        allocatedTotal: 3000,
        difference: 2000,
        cashProgress: "partial",
        version: before.version,
        deliveryStatus: "delivered",
      });
      expect(await versionCount(db, id)).toBe(versions);
    });
  });

  test("超過: 外した額を知らせ、元の充当を取り消して残す額の行（充当日は元のまま）。入金の行は 1 行のまま", async () => {
    await withRollback(async (db) => {
      const s = await setup(db);
      const id = await s.invoice(5000);
      const { entryId, allocationId } = await seedCash(db, {
        side: "receivable",
        partnerId: s.customerId,
        amount: 7000,
        entryDate: "2098-02-01",
        unitId: id,
        allocationDate: "2098-02-03",
      });
      expect(await write(db, id)).toEqual({
        overpay: { side: "receivable", partnerId: s.customerId, amount: 2000, balance: 2000 },
      });
      const rows = await allocationsOf(db, id);
      expect(rows.find((a) => a.id === allocationId)).toMatchObject({ cancelled: true, cancelledBy: USER });
      expect(rows.filter((a) => !a.cancelled)).toEqual([
        expect.objectContaining({ cashEntryId: entryId, amount: 5000, allocationDate: "2098-02-03" }),
      ]);
      // 入金の行は取り消さず金額も変えない。負の入金の行も作らない
      const entries = await db.select().from(cashEntries).where(eq(cashEntries.partnerId, s.customerId));
      expect(entries).toEqual([expect.objectContaining({ id: entryId, amount: 7000, cancelled: false })]);
      expect(await unitRow(db, id)).toMatchObject({ allocatedTotal: 5000, difference: 0, cashProgress: "paid" });
    });
  });
});

describe("readPartnerBalance", () => {
  test("未リンクの返金が無ければ未充当の合計、あれば 符号つき合計 − 請求充当。停止中の取引先も読む", async () => {
    await withRollback(async (db) => {
      const s = await setup(db);
      const id = await s.invoice(5000);
      await seedCash(db, {
        side: "receivable",
        partnerId: s.customerId,
        amount: 5000,
        entryDate: "2098-02-01",
        unitId: id,
        allocated: 3000,
      });
      await db.update(partners).set({ isSuspended: true }).where(eq(partners.id, s.customerId));
      expect(await readPartnerBalance(db, s.customerId, "receivable")).toBe(2000);
      expect(await readPartnerBalance(db, s.customerId, "payable")).toBe(0);
      await seedCash(db, { side: "receivable", partnerId: s.customerId, amount: -500, entryDate: "2098-02-05" });
      expect(await readPartnerBalance(db, s.customerId, "receivable")).toBe(5000 - 500 - 3000);
    });
  });
});

describe("readUnitAllocations", () => {
  test("QueryAllocationsForUnit_and_entry: 取り消していない充当だけ（入金日つき）。別の請求は 0 件。作成時刻は固定幅", async () => {
    await withRollback(async (db) => {
      const s = await setup(db);
      const id = await s.invoice(5000);
      const other = await s.invoice(1000);
      const { entryId } = await seedCash(db, {
        side: "receivable",
        partnerId: s.customerId,
        amount: 300,
        entryDate: "2098-02-01",
        unitId: id,
        allocationDate: "2098-02-03",
      });
      const cancelled = await seedCash(db, {
        side: "receivable",
        partnerId: s.customerId,
        amount: 100,
        entryDate: "2098-02-02",
        unitId: id,
      });
      await db.update(cashAllocations).set({ cancelled: true }).where(eq(cashAllocations.id, cancelled.allocationId!));
      const rows = await readUnitAllocations(db, id);
      expect(rows).toEqual([
        expect.objectContaining({
          cashEntryId: entryId,
          entryDate: "2098-02-01",
          amount: 300,
          allocationDate: "2098-02-03",
        }),
      ]);
      expect(rows[0].createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}$/);
      expect(rows[0].entryCreatedAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}$/);
      expect(await readUnitAllocations(db, other)).toEqual([]);
    });
  });
});

describe("lockPartnerEntries と readLockedSources", () => {
  test("ロックは取り消していない正の入金（充当済みも）。原資はロックした id のうち未充当のあるものだけ", async () => {
    await withRollback(async (db) => {
      const s = await setup(db);
      const id = await s.invoice(5000);
      const cash = (amount: number, unitId?: string) =>
        seedCash(db, { side: "receivable", partnerId: s.customerId, amount, entryDate: "2098-02-01", unitId });
      const e1 = (await cash(1000)).entryId;
      const e2 = (await cash(2000, id)).entryId;
      const e3 = (await cash(700)).entryId;
      await db.update(cashEntries).set({ cancelled: true }).where(eq(cashEntries.id, e3));

      const ids = await lockPartnerEntries(db, s.customerId, "receivable");
      expect(ids).toEqual([e1, e2].sort());
      expect(await readLockedSources(db, s.customerId, "receivable", ids)).toEqual({
        sources: [expect.objectContaining({ id: e1, entryDate: "2098-02-01", unallocated: 1000 })],
        balance: 1000,
      });

      // ロックの後に足した入金は、ids に入れなければ原資に出ない
      const e4 = (await cash(500)).entryId;
      expect((await readLockedSources(db, s.customerId, "receivable", ids)).balance).toBe(1000);
      const withE4 = await readLockedSources(db, s.customerId, "receivable", [...ids, e4]);
      expect(withE4.sources.map((e) => e.id).sort()).toEqual([e1, e4].sort());
      expect(withE4.balance).toBe(1500);
    });
  });

  test("alsoAllocatedTo の支払に充当を持つ出金もロックするが、返すのは請求の側の入金の id だけ", async () => {
    await withRollback(async (db) => {
      const x = await seedOffsetParties(db);
      const payableId = await x.payable("30");
      const r = await seedCash(db, {
        side: "receivable",
        partnerId: x.partnerId,
        amount: 800,
        entryDate: "2098-02-01",
      });
      await seedCash(db, {
        side: "payable",
        partnerId: x.partnerId,
        amount: 1000,
        entryDate: "2098-02-01",
        unitId: payableId,
      });
      const scope = await lockSettlementScope(db, [payableId], { component: false });
      expect(await lockPartnerEntries(db, x.partnerId, "receivable", scope)).toEqual([r.entryId]);
    });
  });
});
