// 責務: 請求／支払の段のロック（lockSettlementScope）の結合テスト（設計 §5.5）。成分のたどり方・1 トランザクション 1 回・トークンの外は書けない。日付は 2098 年
import { eq } from "drizzle-orm";
import { describe, expect, test } from "vitest";

import type { Db } from "@/platform/db/client";
import { offsets } from "@/platform/db/schema";
import { runInTransaction } from "@/platform/tx/run-in-transaction";
import { seedPartner, USER } from "@/testing/purchase-fixtures";
import { seedCarryover, seedOffset, settlementForm } from "@/testing/settlement-fixtures";
import { withRollback } from "@/testing/with-rollback";

import { writeSettlementState } from "./cash-state";
import { saveSettlementUnit } from "./save-settlement-unit";
import { lockSettlementScope } from "./settlement-scope";

/** 同じ取引先の R1・P1・R2・P2 と、相殺 R1–P1・P1–R2 */
async function setup(db: Db) {
  const partnerId = await seedPartner(db, { isCustomer: true });
  const unit = async (side: "receivable" | "payable") =>
    (await saveSettlementUnit(USER, settlementForm({ side, partnerId, issueDate: "2098-01-31" }), db)).id;
  const [r1, p1, r2, p2] = [
    await unit("receivable"),
    await unit("payable"),
    await unit("receivable"),
    await unit("payable"),
  ];
  const offset = (receivableUnitId: string, payableUnitId: string) =>
    seedOffset(db, { partnerId, receivableUnitId, payableUnitId, amount: 0, offsetDate: "2098-02-10" });
  await offset(r1, p1);
  await offset(r2, p1);
  return { partnerId, r1, p1, r2, p2, offset };
}

const lock = (db: Db, seeds: string[], opts?: { component?: boolean; carryoverNeighbors?: boolean }) =>
  runInTransaction(db, USER, async (tx) => (await lockSettlementScope(tx, seeds, opts)).unitIds);

describe("lockSettlementScope", () => {
  test("種から取り消していない相殺でつながる成分を ID 昇順で返す。取り消した相殺はたどらない", async () => {
    await withRollback(async (db) => {
      const s = await setup(db);
      expect(await lock(db, [s.r1])).toEqual([s.r1, s.p1, s.r2].sort());
      const cancelled = await s.offset(s.r2, s.p2);
      await db.update(offsets).set({ cancelled: true }).where(eq(offsets.id, cancelled));
      expect(await lock(db, [s.r1])).toEqual([s.r1, s.p1, s.r2].sort());
    });
  });

  test("component: false は種だけ。空の種は空", async () => {
    await withRollback(async (db) => {
      const s = await setup(db);
      expect(await lock(db, [s.r1], { component: false })).toEqual([s.r1]);
      expect(await lock(db, [])).toEqual([]);
    });
  });

  test("carryoverNeighbors: 種の繰越の隣を種に足してから成分を読む。無ければ種の成分だけ", async () => {
    await withRollback(async (db) => {
      const s = await setup(db);
      // 繰越 R1 → R2' と、R1 の相殺 R1–P1（setup）。R2' は相殺を持たない別の請求
      const b = (
        await saveSettlementUnit(
          USER,
          settlementForm({ side: "receivable", partnerId: s.partnerId, issueDate: "2098-01-31" }),
          db,
        )
      ).id;
      await seedCarryover(db, {
        partnerId: s.partnerId,
        side: "receivable",
        fromUnitId: s.r1,
        toUnitId: b,
        amount: 100,
        carryoverDate: "2098-02-01",
      });
      expect(await lock(db, [b], { carryoverNeighbors: true })).toEqual([b, s.r1, s.p1, s.r2].sort());
      expect(await lock(db, [b])).toEqual([b]);
    });
  });

  test("同じトランザクションで 2 回目は例外", async () => {
    await withRollback(async (db) => {
      const s = await setup(db);
      await expect(
        runInTransaction(db, USER, async (tx) => {
          await lockSettlementScope(tx, [s.r1]);
          await lockSettlementScope(tx, [s.p2]);
        }),
      ).rejects.toThrow("lockSettlementScope は 1 トランザクションで 1 回");
    });
  });

  test("トークンに無い請求／支払は書けない", async () => {
    await withRollback(async (db) => {
      const s = await setup(db);
      await expect(
        runInTransaction(db, USER, async (tx) => {
          const scope = await lockSettlementScope(tx, [s.r1]);
          await writeSettlementState(tx, scope, s.p2);
        }),
      ).rejects.toThrow("ロックしていない請求／支払を書こうとした");
    });
  });
});
