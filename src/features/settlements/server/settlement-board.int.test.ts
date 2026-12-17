// 責務: 精算の表の読み取り（取引先の一覧と 1 取引先の請求／支払・相殺の組・未充当）を実 Postgres で確かめる。日付は他のテストと重ならない 2098
import { describe, expect, test } from "vitest";

import type { Db } from "@/platform/db/client";
import { USER } from "@/testing/purchase-fixtures";
import { seedCash, seedOffset, seedOffsetParties } from "@/testing/settlement-fixtures";
import { withRollback } from "@/testing/with-rollback";

import { postCash } from "./post-cash";
import { getSettlementBoardPartner, listSettlementBoard } from "./settlement-board";
import { voidSettlementUnit } from "./void-settlement-unit";

/**
 * X: R1（07-31・3,500）・R2（08-31・11,500）・P1（08-15・6,000）・未確定の支払 Pu・入金済みで差額 0 の請求 R0・削除した請求。
 * Y: 請求 2,000・支払 4,000。Z: 未確定の支払だけ
 */
async function setup(db: Db) {
  const x = await seedOffsetParties(db);
  const R1 = await x.receivable("35", { issueDate: "2098-07-31" });
  const R2 = await x.receivable("115", { issueDate: "2098-08-31" });
  const P1 = await x.payable("60", x.partnerId, { issueDate: "2098-08-15" });
  const Pu = await x.payable("", x.partnerId, { issueDate: "2098-08-20" });
  const R0 = await x.receivable("10", { issueDate: "2098-07-01" });
  await postCash(USER, { unitId: R0, side: "receivable", amount: 1000, entryDate: "2098-07-05", memo: null }, db);
  const voided = await x.receivable("50", { issueDate: "2098-07-02" });
  await voidSettlementUnit(USER, { id: voided, version: 1 }, db);

  const y = await seedOffsetParties(db);
  await y.receivable("20");
  await y.payable("40");

  const z = await seedOffsetParties(db);
  await z.payable("");
  return { X: x.partnerId, Y: y.partnerId, Z: z.partnerId, R1, R2, P1, Pu };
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
        [s.P1, false],
        [s.Pu, true],
      ]);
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
});
