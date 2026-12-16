// 責務: 相殺の選択（selectOffsets。設計 §4.2・§5.4・§5.6・§7.5 の 4a）の結合テスト。登録・選び直し・選んだ順・残り 0 の相手・全部 0・seen・version・相手の検証。日付は 2098 年
import { asc, eq } from "drizzle-orm";
import { describe, expect, test } from "vitest";

import type { Db } from "@/platform/db/client";
import {
  offsetAmounts,
  offsetGenerations,
  offsets,
  settlementUnitVersions,
  settlementUnits,
} from "@/platform/db/schema";
import { CONFLICT_MESSAGE, NOT_FOUND_MESSAGE } from "@/platform/errors";
import { seedPartner, USER } from "@/testing/purchase-fixtures";
import { seedCash, seedOffset, seedOffsetParties } from "@/testing/settlement-fixtures";
import { withRollback } from "@/testing/with-rollback";

import { CancelOffsetInput, OFFSET_COPY, SelectOffsetsInput } from "../rules/offsets";
import { payableWeightBlocked } from "../rules/settlement-input";
import { cancelOffset } from "./cancel-offset";
import { selectOffsets } from "./select-offsets";
import { setDeliveryStatus } from "./set-delivery-status";
import { voidSettlementUnit } from "./void-settlement-unit";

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
/** R の相殺（取消も含む）と最新の世代の額 */
const offsetsOf = (db: Db, receivableUnitId: string) =>
  db
    .select({
      id: offsets.id,
      payableUnitId: offsets.payableUnitId,
      cancelled: offsets.cancelled,
      amount: offsetAmounts.amount,
    })
    .from(offsets)
    .innerJoin(offsetAmounts, eq(offsetAmounts.offsetId, offsets.id))
    .where(eq(offsets.receivableUnitId, receivableUnitId));
const liveOf = async (db: Db, receivableUnitId: string) =>
  (await offsetsOf(db, receivableUnitId)).filter((o) => !o.cancelled);
const generations = (db: Db, offsetId: string) =>
  db
    .select({
      generation: offsetGenerations.generation,
      amount: offsetGenerations.amount,
      offsetDate: offsetGenerations.offsetDate,
      memo: offsetGenerations.memo,
    })
    .from(offsetGenerations)
    .where(eq(offsetGenerations.offsetId, offsetId))
    .orderBy(asc(offsetGenerations.generation));

const select = (
  db: Db,
  o: {
    unitId: string;
    side?: "receivable" | "payable";
    version: number;
    picked: string[];
    memo?: string | null;
    seen?: string[];
  },
) =>
  selectOffsets(
    USER,
    SelectOffsetsInput.parse({
      unitId: o.unitId,
      side: o.side ?? "receivable",
      version: o.version,
      picked: o.picked,
      memo: o.memo ?? null,
      seenOffsetIds: o.seen ?? [],
    }),
    "2098-03-01",
    db,
  );

describe("selectOffsets", () => {
  test("登録: R で [P] → 相殺 4,000（世代 1）、R の対象額 6,000、P の対象額 0・決済済み、交付済の P は再交付必要、R・P に reclosed の版", async () => {
    await withRollback(async (db) => {
      const s = await seedOffsetParties(db);
      const R = await s.receivable("100");
      const P = await s.payable("40");
      await setDeliveryStatus(USER, { id: P, version: 1, to: "delivered" }, db);
      const pVersion = (await unitRow(db, P)).version;

      const r = await select(db, { unitId: R, version: 1, picked: [P] });

      const [o] = await liveOf(db, R);
      expect(o).toMatchObject({ payableUnitId: P, amount: 4000 });
      expect(await generations(db, o.id)).toEqual([
        { generation: 1, amount: 4000, offsetDate: "2098-03-01", memo: null },
      ]);
      expect(await unitRow(db, R)).toMatchObject({ version: r.version, offsetAmount: 4000, targetAmount: 6000 });
      expect(r.version).toBe(2);
      expect(await unitRow(db, P)).toMatchObject({
        version: pVersion + 1,
        offsetAmount: 4000,
        targetAmount: 0,
        cashProgress: "paid",
        deliveryStatus: "needs_redelivery",
      });
      expect(await lastChange(db, R)).toBe("reclosed");
      expect(await lastChange(db, P)).toBe("reclosed");
    });
  });

  test("Apply_offset_selections_keeps_logical_id_and_cancels_deselected: [P]・memo「更新」→ 同じ id、世代 2 は同じ額で memo「更新」・日付は世代 1 のまま、version と交付は変わらない（仮決定 24）。[] → 取消", async () => {
    await withRollback(async (db) => {
      const s = await seedOffsetParties(db);
      const R = await s.receivable("100");
      const P = await s.payable("40");
      const O = await seedOffset(db, {
        partnerId: s.partnerId,
        receivableUnitId: R,
        payableUnitId: P,
        amount: 4000,
        offsetDate: "2098-02-10",
      });
      // 交付の切替の締め直しで列をそろえ、交付済にする
      await setDeliveryStatus(USER, { id: R, version: 1, to: "delivered" }, db);
      await setDeliveryStatus(USER, { id: P, version: (await unitRow(db, P)).version, to: "delivered" }, db);
      const [rBefore, pBefore] = [await unitRow(db, R), await unitRow(db, P)];
      expect(rBefore).toMatchObject({ offsetAmount: 4000, deliveryStatus: "delivered" });

      const r = await select(db, { unitId: R, version: rBefore.version, picked: [P], memo: "更新", seen: [O] });

      expect((await liveOf(db, R)).map((o) => o.id)).toEqual([O]);
      expect(await generations(db, O)).toEqual([
        { generation: 1, amount: 4000, offsetDate: "2098-02-10", memo: null },
        { generation: 2, amount: 4000, offsetDate: "2098-02-10", memo: "更新" },
      ]);
      expect(r.version).toBe(rBefore.version);
      expect(await unitRow(db, R)).toMatchObject({ version: rBefore.version, deliveryStatus: "delivered" });
      expect(await unitRow(db, P)).toMatchObject({ version: pBefore.version, deliveryStatus: "delivered" });

      await select(db, { unitId: R, version: r.version, picked: [], seen: [O] });

      expect(await offsetsOf(db, R)).toMatchObject([{ id: O, cancelled: true }]);
      expect(await liveOf(db, R)).toEqual([]);
      expect(await unitRow(db, R)).toMatchObject({ offsetAmount: 0, targetAmount: 10000 });
    });
  });

  test("選んだ順: R 9,000 で [P1（2,500）, P2（8,000）] → 2,500・6,500、[P2, P1] で選び直すと 8,000・1,000", async () => {
    await withRollback(async (db) => {
      const s = await seedOffsetParties(db);
      const R = await s.receivable("90");
      const P1 = await s.payable("25");
      const P2 = await s.payable("80");
      const amounts = async () =>
        Object.fromEntries((await liveOf(db, R)).map((o) => [o.payableUnitId === P1 ? "P1" : "P2", o.amount]));

      const r = await select(db, { unitId: R, version: 1, picked: [P1, P2] });
      expect(await amounts()).toEqual({ P1: 2500, P2: 6500 });

      const seen = (await liveOf(db, R)).map((o) => o.id);
      await select(db, { unitId: R, version: r.version, picked: [P2, P1], seen });
      expect(await amounts()).toEqual({ P1: 1000, P2: 8000 });
      expect(await unitRow(db, R)).toMatchObject({ offsetAmount: 9000, targetAmount: 0 });
    });
  });

  test("残り 0 の結んでいる相手（仮決定 23）: P の上限がほかの相殺で使い切られ R–P が 0 → [P] で更新しても取り消さず 0 のまま", async () => {
    await withRollback(async (db) => {
      const s = await seedOffsetParties(db);
      const R = await s.receivable("100");
      const R2 = await s.receivable("40");
      const P = await s.payable("40");
      await seedOffset(db, {
        partnerId: s.partnerId,
        receivableUnitId: R2,
        payableUnitId: P,
        amount: 4000,
        offsetDate: "2098-02-01",
      });
      const O = await seedOffset(db, {
        partnerId: s.partnerId,
        receivableUnitId: R,
        payableUnitId: P,
        amount: 0,
        offsetDate: "2098-02-10",
      });

      await select(db, { unitId: R, version: 1, picked: [P], seen: [O] });

      expect(await liveOf(db, R)).toEqual([{ id: O, payableUnitId: P, cancelled: false, amount: 0 }]);
      expect(await liveOf(db, R2)).toMatchObject([{ payableUnitId: P, amount: 4000 }]);
    });
  });

  test("全部 0: R の余地 0 で新しい [P] → 「相殺額は0より大きい必要があります。」、相殺の行が無い", async () => {
    await withRollback(async (db) => {
      const s = await seedOffsetParties(db);
      const R = await s.receivable("100");
      const P = await s.payable("40");
      await seedCash(db, {
        side: "receivable",
        partnerId: s.partnerId,
        amount: 10000,
        entryDate: "2098-02-01",
        unitId: R,
      });

      await expect(select(db, { unitId: R, version: 1, picked: [P] })).rejects.toMatchObject({
        code: "rule_violation",
        message: OFFSET_COPY.zeroMessage,
      });
      expect(OFFSET_COPY.zeroMessage).toBe("相殺額は0より大きい必要があります。");
      expect(await offsetsOf(db, R)).toEqual([]);
    });
  });

  test("seen（§7.5）: 相殺 2 本を見た後に 3 本目が足されると衝突で何も変わらない。見た 1 本が取り消されているだけなら通る", async () => {
    await withRollback(async (db) => {
      const s = await seedOffsetParties(db);
      const R = await s.receivable("100");
      const [P1, P2, P3] = [await s.payable("10"), await s.payable("10"), await s.payable("10")];
      const offset = (P: string, offsetDate: string) =>
        seedOffset(db, { partnerId: s.partnerId, receivableUnitId: R, payableUnitId: P, amount: 1000, offsetDate });
      const O1 = await offset(P1, "2098-02-01");
      const O2 = await offset(P2, "2098-02-02");
      await offset(P3, "2098-02-03");
      const before = await unitRow(db, R);

      await expect(select(db, { unitId: R, version: 1, picked: [P1, P2], seen: [O1, O2] })).rejects.toThrow(
        CONFLICT_MESSAGE,
      );
      expect((await liveOf(db, R)).map((o) => o.amount)).toEqual([1000, 1000, 1000]);
      expect(await generations(db, O1)).toHaveLength(1);
      expect(await unitRow(db, R)).toEqual(before);
    });

    await withRollback(async (db) => {
      const s = await seedOffsetParties(db);
      const R = await s.receivable("100");
      const [P1, P2] = [await s.payable("10"), await s.payable("10")];
      const offset = (P: string, offsetDate: string) =>
        seedOffset(db, { partnerId: s.partnerId, receivableUnitId: R, payableUnitId: P, amount: 1000, offsetDate });
      const O1 = await offset(P1, "2098-02-01");
      const O2 = await offset(P2, "2098-02-02");
      await db.update(offsets).set({ cancelled: true }).where(eq(offsets.id, O1));

      await select(db, { unitId: R, version: 1, picked: [P2], seen: [O1, O2] });
      expect((await liveOf(db, R)).map((o) => o.id)).toEqual([O2]);
    });
  });

  test("version の違い → 衝突。別の取引先の P → not_found。清算重量未確定の P を選ぶ → 衝突、未確定の P の詳細から選ぶ → 止める", async () => {
    await withRollback(async (db) => {
      const s = await seedOffsetParties(db);
      const R = await s.receivable("100");
      const P = await s.payable("40");
      const other = await s.payable("40", await seedPartner(db));
      const unconfirmed = await s.payable("");

      await expect(select(db, { unitId: R, version: 2, picked: [P] })).rejects.toThrow(CONFLICT_MESSAGE);
      await expect(select(db, { unitId: R, version: 1, picked: [other] })).rejects.toMatchObject({
        code: "rule_violation",
        message: NOT_FOUND_MESSAGE,
      });
      await expect(select(db, { unitId: R, version: 1, picked: [unconfirmed] })).rejects.toThrow(CONFLICT_MESSAGE);
      await expect(select(db, { unitId: unconfirmed, side: "payable", version: 1, picked: [R] })).rejects.toMatchObject(
        {
          code: "rule_violation",
          message: "所属の仕入に清算重量未確定の明細があるため、相殺できません。",
        },
      );
      expect(payableWeightBlocked("相殺").fact).toBe("所属の仕入に清算重量未確定の明細があるため、相殺できません。");
      // side の違う入力・自分を選ぶのも not_found
      await expect(select(db, { unitId: R, side: "payable", version: 1, picked: [P] })).rejects.toThrow(
        NOT_FOUND_MESSAGE,
      );
      await expect(select(db, { unitId: R, version: 1, picked: [R] })).rejects.toThrow(NOT_FOUND_MESSAGE);
      expect(await offsetsOf(db, R)).toEqual([]);
    });
  });

  test("Review Focus 3: P を見た後に P を削除（相殺は取消済）→ [P] で更新は衝突で何も書かない。[] で更新は通る", async () => {
    await withRollback(async (db) => {
      const s = await seedOffsetParties(db);
      const R = await s.receivable("100");
      const P = await s.payable("40");
      const O = await seedOffset(db, {
        partnerId: s.partnerId,
        receivableUnitId: R,
        payableUnitId: P,
        amount: 4000,
        offsetDate: "2098-02-10",
      });
      await voidSettlementUnit(USER, { id: P, version: (await unitRow(db, P)).version }, db);
      expect(await offsetsOf(db, R)).toMatchObject([{ id: O, cancelled: true }]);
      const before = await unitRow(db, R);

      await expect(select(db, { unitId: R, version: before.version, picked: [P], seen: [O] })).rejects.toThrow(
        CONFLICT_MESSAGE,
      );
      expect(await offsetsOf(db, R)).toMatchObject([{ id: O, cancelled: true }]);
      expect(await generations(db, O)).toHaveLength(1);
      expect(await unitRow(db, R)).toEqual(before);

      await select(db, { unitId: R, version: before.version, picked: [], seen: [O] });
      expect(await liveOf(db, R)).toEqual([]);
      expect(await db.select().from(offsets).where(eq(offsets.receivableUnitId, R))).toHaveLength(1);
    });
  });

  /** その請求／支払の最新の版 */
  const lastVersion = async (db: Db, id: string) =>
    (
      await db
        .select()
        .from(settlementUnitVersions)
        .where(eq(settlementUnitVersions.unitId, id))
        .orderBy(asc(settlementUnitVersions.version))
    ).at(-1)!;

  test("同じ額で相手を入れ替える（WinUI は相殺を足す・取り消すたびに両側を再交付必要）: 交付済の R の相殺 P1 1,000 → P2 1,000 で R の version が上がり再交付必要、最新の版の offsets は P2。P1・P2 も reclosed", async () => {
    await withRollback(async (db) => {
      const s = await seedOffsetParties(db);
      const R = await s.receivable("100");
      const P1 = await s.payable("10");
      const P2 = await s.payable("10");
      const first = await select(db, { unitId: R, version: 1, picked: [P1] });
      const [o1] = await liveOf(db, R);
      await setDeliveryStatus(USER, { id: R, version: first.version, to: "delivered" }, db);
      const before = await unitRow(db, R);
      expect(before).toMatchObject({ offsetAmount: 1000, deliveryStatus: "delivered" });

      const r = await select(db, { unitId: R, version: before.version, picked: [P2], seen: [o1.id] });

      const [o2] = await liveOf(db, R);
      expect(o2).toMatchObject({ payableUnitId: P2, amount: 1000 });
      expect(r.version).toBe(before.version + 1);
      expect(await unitRow(db, R)).toMatchObject({
        version: before.version + 1,
        offsetAmount: 1000,
        deliveryStatus: "needs_redelivery",
      });
      const latest = await lastVersion(db, R);
      expect(latest).toMatchObject({ version: before.version + 1, change: "reclosed" });
      expect((latest.snapshot as { offsets?: unknown }).offsets).toEqual([{ offsetId: o2.id, amount: 1000 }]);
      expect(await lastChange(db, P1)).toBe("reclosed");
      expect(await lastChange(db, P2)).toBe("reclosed");
    });
  });

  test("額 0 の相殺の取消（合計は変わらない）: 交付済の R の version が上がり再交付必要、最新の版の offsets は空。P も reclosed", async () => {
    await withRollback(async (db) => {
      const s = await seedOffsetParties(db);
      const R = await s.receivable("100");
      const P = await s.payable("10");
      // P は出金で払い切り（相殺上限 0）なので R–P は 0 のまま
      await seedCash(db, { side: "payable", partnerId: s.partnerId, amount: 1000, entryDate: "2098-02-01", unitId: P });
      const O = await seedOffset(db, {
        partnerId: s.partnerId,
        receivableUnitId: R,
        payableUnitId: P,
        amount: 0,
        offsetDate: "2098-02-10",
      });
      await setDeliveryStatus(USER, { id: R, version: 1, to: "delivered" }, db);
      const before = await unitRow(db, R);
      expect(before).toMatchObject({ offsetAmount: 0, deliveryStatus: "delivered" });
      const pVersion = (await unitRow(db, P)).version;

      const r = await cancelOffset(
        USER,
        CancelOffsetInput.parse({ offsetId: O, unitId: R, side: "receivable", version: before.version }),
        db,
      );

      expect(r.version).toBe(before.version + 1);
      expect(await unitRow(db, R)).toMatchObject({ version: before.version + 1, deliveryStatus: "needs_redelivery" });
      const latest = await lastVersion(db, R);
      expect(latest.change).toBe("reclosed");
      expect((latest.snapshot as { offsets?: unknown }).offsets).toEqual([]);
      expect(await unitRow(db, P)).toMatchObject({ version: pVersion + 1 });
      expect(await lastChange(db, P)).toBe("reclosed");
    });
  });
});
