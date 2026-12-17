// 責務: 精算の表の読み取り（取引先の一覧と 1 取引先の請求／支払・相殺の組・未充当）を実 Postgres で確かめる。日付は他のテストと重ならない 2098
import { eq, inArray } from "drizzle-orm";
import { describe, expect, test } from "vitest";

import type { Db } from "@/platform/db/client";
import { offsets, purchaseDocuments, purchaseLines, settlementUnits } from "@/platform/db/schema";
import { CANCEL_MARK } from "@/platform/tx/cancel-mark";
import { USER } from "@/testing/purchase-fixtures";
import { seedCash, seedOffset, seedOffsetParties } from "@/testing/settlement-fixtures";
import { withRollback } from "@/testing/with-rollback";

import { postCash } from "./post-cash";
import { getSettlementBoardPartner, listSettlementBoard } from "./settlement-board";
import { voidSettlementUnit } from "./void-settlement-unit";

/**
 * X: R1（07-31・3,500）・R2（08-31・11,500）・P1（08-15・6,000）・未確定の支払 Pu（差額 0）・
 *    差額 5,000 の支払を作ってから明細を未確定にした Pd（06-01。一番古い）・入金済みで差額 0 の請求 R0・削除した請求。
 * Y: 請求 2,000・支払 4,000。Z: 未確定の支払だけ
 */
async function setup(db: Db) {
  const x = await seedOffsetParties(db);
  const R1 = await x.receivable("35", { issueDate: "2098-07-31" });
  const R2 = await x.receivable("115", { issueDate: "2098-08-31" });
  const P1 = await x.payable("60", x.partnerId, { issueDate: "2098-08-15" });
  const Pu = await x.payable("", x.partnerId, { issueDate: "2098-08-20" });
  const Pd = await x.payable("50", x.partnerId, { issueDate: "2098-06-01" });
  const docs = db
    .select({ id: purchaseDocuments.id })
    .from(purchaseDocuments)
    .where(eq(purchaseDocuments.settlementUnitId, Pd));
  await db
    .update(purchaseLines)
    .set({ quantity: null, lineAmount: null })
    .where(inArray(purchaseLines.documentId, docs));
  const R0 = await x.receivable("10", { issueDate: "2098-07-01" });
  await postCash(USER, { unitId: R0, side: "receivable", amount: 1000, entryDate: "2098-07-05", memo: null }, db);
  const voided = await x.receivable("50", { issueDate: "2098-07-02" });
  await voidSettlementUnit(USER, { id: voided, version: 1 }, db);

  const y = await seedOffsetParties(db);
  await y.receivable("20");
  await y.payable("40");

  const z = await seedOffsetParties(db);
  await z.payable("");
  return { X: x.partnerId, Y: y.partnerId, Z: z.partnerId, R0, R1, R2, P1, Pu, Pd, x };
}

describe("listSettlementBoard", () => {
  test("差額 > 0 の合計と未確定の支払。|net| の大きい順", async () => {
    await withRollback(async (db) => {
      const s = await setup(db);
      const mine = new Set([s.X, s.Y, s.Z]);
      const rows = (await listSettlementBoard(db)).filter((r) => mine.has(r.partnerId));
      expect(rows.map((r) => r.partnerId)).toEqual([s.X, s.Y, s.Z]);
      expect(rows[0]).toMatchObject({ receivable: 15000, payable: 6000, net: 9000, oldestIssueDate: "2098-07-31" });
      expect(rows[1]).toMatchObject({ receivable: 2000, payable: 4000, net: -2000 });
      expect(rows[2]).toMatchObject({ receivable: 0, payable: 0, net: 0, oldestIssueDate: null });
    });
  });

  test("|net| で並べる: 差引 −5,000 は +3,000 より先", async () => {
    await withRollback(async (db) => {
      const plus = await seedOffsetParties(db);
      await plus.receivable("30");
      const minus = await seedOffsetParties(db);
      await minus.payable("50");
      const mine = new Set([plus.partnerId, minus.partnerId]);
      const rows = (await listSettlementBoard(db)).filter((r) => mine.has(r.partnerId));
      expect(rows.map((r) => [r.partnerId, r.net])).toEqual([
        [minus.partnerId, -5000],
        [plus.partnerId, 3000],
      ]);
    });
  });
});

describe("getSettlementBoardPartner", () => {
  test("表と同じ条件の行・相殺の組・未充当", async () => {
    await withRollback(async (db) => {
      const s = await setup(db);
      await seedCash(db, { side: "receivable", partnerId: s.X, amount: 1000, entryDate: "2098-08-01" });

      const b = await getSettlementBoardPartner(s.X, db);
      expect(b).not.toBeNull();
      expect(b!.receivables.map((u) => u.id)).toEqual([s.R1, s.R2]);
      expect(b!.payables.map((u) => [u.id, u.amountUnconfirmed])).toEqual([
        [s.Pd, true],
        [s.P1, false],
        [s.Pu, true],
      ]);
      expect(b!.payables[0].difference).toBe(5000);
      expect(b!.receivables[0]).toMatchObject({ issueDate: "2098-07-31", difference: 3500, amountUnconfirmed: false });
      expect(b!.linked).toEqual([]);
      expect(b!.sources.receivable.sources).toHaveLength(1);
      expect(b!.sources.receivable.balance).toBe(1000);
      expect(b!.sources.payable).toEqual({ sources: [], balance: 0 });

      await seedOffset(db, {
        partnerId: s.X,
        receivableUnitId: s.R1,
        payableUnitId: s.P1,
        amount: 1000,
        offsetDate: "2098-08-31",
      });
      expect((await getSettlementBoardPartner(s.X, db))!.linked).toEqual([{ receivableId: s.R1, payableId: s.P1 }]);

      expect(await getSettlementBoardPartner(crypto.randomUUID(), db)).toBeNull();
    });
  });

  test("表に出ない行との相殺・取り消した相殺は linked に入らない", async () => {
    await withRollback(async (db) => {
      const s = await setup(db);
      const offset = (receivableUnitId: string, payableUnitId: string) =>
        seedOffset(db, { partnerId: s.X, receivableUnitId, payableUnitId, amount: 100, offsetDate: "2098-08-31" });
      await offset(s.R0, s.P1); // R0 は差額 0 で表に出ない
      const cancelled = await offset(s.R2, s.P1);
      await db.update(offsets).set(CANCEL_MARK).where(eq(offsets.id, cancelled));
      expect((await getSettlementBoardPartner(s.X, db))!.linked).toEqual([]);
    });
  });

  test("未リンクの返金があると未充当は原資の和より小さい", async () => {
    await withRollback(async (db) => {
      const s = await setup(db);
      await seedCash(db, { side: "receivable", partnerId: s.X, amount: 1000, entryDate: "2098-08-01" });
      await seedCash(db, { side: "receivable", partnerId: s.X, amount: -300, entryDate: "2098-08-02" });
      const { sources } = (await getSettlementBoardPartner(s.X, db))!;
      expect(sources.receivable.sources.map((e) => e.unallocated)).toEqual([1000]);
      expect(sources.receivable.balance).toBe(700);
    });
  });

  test("同じ発行日の行は unit_number の C の順（大文字が小文字より先）", async () => {
    await withRollback(async (db) => {
      const s = await setup(db);
      const a = await s.x.receivable("1", { issueDate: "2098-09-01" });
      const B = await s.x.receivable("1", { issueDate: "2098-09-01" });
      const tag = crypto.randomUUID().slice(0, 8);
      await db
        .update(settlementUnits)
        .set({ unitNumber: `${tag}-a` })
        .where(eq(settlementUnits.id, a));
      await db
        .update(settlementUnits)
        .set({ unitNumber: `${tag}-B` })
        .where(eq(settlementUnits.id, B));
      const ids = (await getSettlementBoardPartner(s.X, db))!.receivables.map((u) => u.id);
      expect(ids.slice(-2)).toEqual([B, a]);
    });
  });
});
