// 責務: 相殺の取消（cancelOffset。設計 §4.4・§5.4）の結合テスト。両側の対象額と版・取消済・version・相手でない請求／支払。日付は 2098 年
import { asc, eq } from "drizzle-orm";
import { describe, expect, test } from "vitest";

import type { Db } from "@/platform/db/client";
import { offsets, settlementUnitVersions, settlementUnits } from "@/platform/db/schema";
import { CONFLICT_MESSAGE, NOT_FOUND_MESSAGE } from "@/platform/errors";
import { USER } from "@/testing/purchase-fixtures";
import { seedOffsetParties } from "@/testing/settlement-fixtures";
import { withRollback } from "@/testing/with-rollback";

import { CASH_MESSAGES } from "../rules/cash";
import { CancelOffsetInput, SelectOffsetsInput } from "../rules/offsets";
import { cancelOffset } from "./cancel-offset";
import { selectOffsets } from "./select-offsets";

const unitRow = async (db: Db, id: string) =>
  (await db.select().from(settlementUnits).where(eq(settlementUnits.id, id)))[0];
const lastChange = async (db: Db, id: string) =>
  (
    await db
      .select({ change: settlementUnitVersions.change })
      .from(settlementUnitVersions)
      .where(eq(settlementUnitVersions.unitId, id))
      .orderBy(asc(settlementUnitVersions.version))
  ).at(-1)!.change;

/** R（10,000）で P（4,000）を選んで相殺 4,000 を作る。R は v2 */
async function offsetPair(db: Db) {
  const s = await seedOffsetParties(db);
  const R = await s.receivable("100");
  const P = await s.payable("40");
  await selectOffsets(
    USER,
    SelectOffsetsInput.parse({ unitId: R, side: "receivable", version: 1, picked: [P], memo: null, seenOffsetIds: [] }),
    "2098-03-01",
    db,
  );
  const [o] = await db.select({ id: offsets.id }).from(offsets).where(eq(offsets.receivableUnitId, R));
  return { ...s, R, P, O: o.id };
}

const cancel = (db: Db, o: { offsetId: string; unitId: string; side?: "receivable" | "payable"; version: number }) =>
  cancelOffset(USER, CancelOffsetInput.parse({ side: "receivable", ...o }), db);

describe("cancelOffset", () => {
  test("取消 → R の対象額 10,000・P 4,000、両方に reclosed。もう一度 → 「すでに取り消されています。」", async () => {
    await withRollback(async (db) => {
      const x = await offsetPair(db);
      const [rBefore, pBefore] = [await unitRow(db, x.R), await unitRow(db, x.P)];
      expect(rBefore).toMatchObject({ version: 2, targetAmount: 6000 });

      const r = await cancel(db, { offsetId: x.O, unitId: x.R, version: 2 });

      expect(r.version).toBe(3);
      const [o] = await db.select().from(offsets).where(eq(offsets.id, x.O));
      expect(o.cancelled).toBe(true);
      expect(await unitRow(db, x.R)).toMatchObject({ version: 3, offsetAmount: 0, targetAmount: 10000 });
      expect(await unitRow(db, x.P)).toMatchObject({
        version: pBefore.version + 1,
        offsetAmount: 0,
        targetAmount: 4000,
        // 相殺で決済済みになっていた P は、相殺が無くなって未出金・要精算
        cashProgress: "unpaid",
        needsSettlement: true,
      });
      expect(await lastChange(db, x.R)).toBe("reclosed");
      expect(await lastChange(db, x.P)).toBe("reclosed");

      await expect(cancel(db, { offsetId: x.O, unitId: x.R, version: 3 })).rejects.toMatchObject({
        code: "rule_violation",
        message: CASH_MESSAGES.alreadyCancelled,
      });
      expect(CASH_MESSAGES.alreadyCancelled).toBe("すでに取り消されています。");
    });
  });

  test("P の詳細からも取り消せる。version の違い → 衝突。相手でない請求／支払・side の違い → not_found", async () => {
    await withRollback(async (db) => {
      const x = await offsetPair(db);
      const other = await x.receivable("10");
      const pVersion = (await unitRow(db, x.P)).version;

      await expect(cancel(db, { offsetId: x.O, unitId: x.R, version: 1 })).rejects.toThrow(CONFLICT_MESSAGE);
      await expect(cancel(db, { offsetId: x.O, unitId: other, version: 1 })).rejects.toThrow(NOT_FOUND_MESSAGE);
      await expect(cancel(db, { offsetId: x.O, unitId: x.P, version: pVersion })).rejects.toThrow(NOT_FOUND_MESSAGE);
      // 無い offsetId
      await expect(
        cancel(db, { offsetId: "99999999-9999-4999-8999-999999999999", unitId: x.R, version: 2 }),
      ).rejects.toThrow(NOT_FOUND_MESSAGE);

      await cancel(db, { offsetId: x.O, unitId: x.P, side: "payable", version: pVersion });
      expect(await unitRow(db, x.R)).toMatchObject({ targetAmount: 10000 });
    });
  });
});
