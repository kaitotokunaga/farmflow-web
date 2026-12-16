// 責務: 繰越の読み取りと差額の部品（readCarryoverLinks・liveDifference）の結合テスト（設計 §5.3、計画で決めたこと 2・18）。日付は 2098 年
import { and, eq } from "drizzle-orm";
import { describe, expect, test } from "vitest";

import type { Db } from "@/platform/db/client";
import { carryovers, offsetGenerations, settlementUnits } from "@/platform/db/schema";
import { NOT_FOUND_MESSAGE } from "@/platform/errors";
import { CANCEL_MARK } from "@/platform/tx/cancel-mark";
import { runInTransaction } from "@/platform/tx/run-in-transaction";
import { USER } from "@/testing/purchase-fixtures";
import { seedCarryover, seedCash, seedOffset, seedOffsetParties } from "@/testing/settlement-fixtures";
import { withRollback } from "@/testing/with-rollback";

import { liveDifference, readCarryoverLinks } from "./carryovers";
import { lockSettlementScope } from "./settlement-scope";

const unitRow = async (db: Db, id: string) =>
  (await db.select().from(settlementUnits).where(eq(settlementUnits.id, id)))[0];

describe("liveDifference", () => {
  test("清算額 10,000・相殺 4,000（世代 2 が 3,000）・受入 500・入金 3,000 → 4,500。列は読まない", async () => {
    await withRollback(async (db) => {
      const s = await seedOffsetParties(db);
      const R = await s.receivable("100", { issueDate: "2098-01-31" });
      const P = await s.payable("40");
      const R0 = await s.receivable("5", { issueDate: "2098-01-10" });
      const O = await seedOffset(db, {
        partnerId: s.partnerId,
        receivableUnitId: R,
        payableUnitId: P,
        amount: 4000,
        offsetDate: "2098-02-10",
      });
      await db.insert(offsetGenerations).values({ offsetId: O, generation: 2, amount: 3000, offsetDate: "2098-02-10" });
      await seedCarryover(db, {
        partnerId: s.partnerId,
        side: "receivable",
        fromUnitId: R0,
        toUnitId: R,
        amount: 500,
        carryoverDate: "2098-02-01",
      });
      await seedCash(db, {
        side: "receivable",
        partnerId: s.partnerId,
        amount: 3000,
        entryDate: "2098-02-05",
        unitId: R,
      });

      // 列は保存のときのまま（相殺・繰越・入金を入れたあと書き戻していない）
      expect(await unitRow(db, R)).toMatchObject({ clearingAmount: 10000, difference: 10000 });
      const d = await runInTransaction(db, USER, async (tx) =>
        liveDifference(tx, await lockSettlementScope(tx, [R]), R),
      );
      expect(d).toBe(4500);
    });
  });

  test("トークンの外の id は例外、行が無ければ not_found", async () => {
    await withRollback(async (db) => {
      const s = await seedOffsetParties(db);
      const R = await s.receivable("100");
      const P = await s.payable("40");
      await expect(
        runInTransaction(db, USER, async (tx) => liveDifference(tx, await lockSettlementScope(tx, [R]), P)),
      ).rejects.toThrow("ロックしていない請求／支払を書こうとした");
      // 無い id もトークンには入る（lockSettlementScope は無い種で止めない）
      const missing = crypto.randomUUID();
      await expect(
        runInTransaction(db, USER, async (tx) => liveDifference(tx, await lockSettlementScope(tx, [missing]), missing)),
      ).rejects.toThrow(NOT_FOUND_MESSAGE);
    });
  });
});

describe("readCarryoverLinks", () => {
  test("取り消していない、その取引先・side の繰越を 日付 → id の順で", async () => {
    await withRollback(async (db) => {
      const s = await seedOffsetParties(db);
      const [r1, r2, r3, r4, to] = [
        await s.receivable("1", { issueDate: "2098-01-10" }),
        await s.receivable("1", { issueDate: "2098-01-11" }),
        await s.receivable("1", { issueDate: "2098-01-12" }),
        await s.receivable("1", { issueDate: "2098-01-13" }),
        await s.receivable("1", { issueDate: "2098-01-31" }),
      ];
      const p1 = await s.payable("1", s.partnerId, { issueDate: "2098-01-10" });
      const p2 = await s.payable("1", s.partnerId, { issueDate: "2098-01-31" });
      const carry = (fromUnitId: string, amount: number, carryoverDate: string) =>
        seedCarryover(db, {
          partnerId: s.partnerId,
          side: "receivable",
          fromUnitId,
          toUnitId: to,
          amount,
          carryoverDate,
        });
      const late1 = await carry(r1, 100, "2098-02-05");
      const early = await carry(r2, 200, "2098-02-01");
      const late2 = await carry(r3, 300, "2098-02-05");
      const cancelled = await carry(r4, 400, "2098-01-20");
      await runInTransaction(db, USER, (tx) =>
        tx
          .update(carryovers)
          .set(CANCEL_MARK)
          .where(and(eq(carryovers.id, cancelled), eq(carryovers.cancelled, false))),
      );
      await seedCarryover(db, {
        partnerId: s.partnerId,
        side: "payable",
        fromUnitId: p1,
        toUnitId: p2,
        amount: 500,
        carryoverDate: "2098-01-15",
      });

      const links = await readCarryoverLinks(db, { partnerId: s.partnerId, side: "receivable" });
      // 並び: 日付の早い early が先、同じ日の 2 本は id の順。取り消した 1 本と payable の 1 本は出ない
      expect(links.map((l) => l.id)).toEqual([early, ...[late1, late2].sort()]);
      // 中身は id で引いて確かめる
      const byId = new Map(links.map((l) => [l.id, l]));
      expect(byId.get(early)).toEqual({ id: early, fromUnitId: r2, toUnitId: to, amount: 200, date: "2098-02-01" });
      expect(byId.get(late1)).toEqual({ id: late1, fromUnitId: r1, toUnitId: to, amount: 100, date: "2098-02-05" });
      expect(byId.get(late2)).toEqual({ id: late2, fromUnitId: r3, toUnitId: to, amount: 300, date: "2098-02-05" });
    });
  });
});
