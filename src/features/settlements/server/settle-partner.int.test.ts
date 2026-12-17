// 責務: 精算（settlePartner。設計 §5.9・§7.5 の 4c-1〜4c-6）の結合テスト。相殺 → 入金／出金 → 前からの未充当の充当、何もしない入力・止め。
//       日付は 2098 年、「今日」は 2098-12-16
import { and, asc, eq, inArray } from "drizzle-orm";
import { describe, expect, test } from "vitest";

import type { DateOnly } from "@/core/primitives";
import type { Db } from "@/platform/db/client";
import {
  cashAllocations,
  cashEntries,
  cashEntryBalances,
  offsetAmounts,
  offsetGenerations,
  offsets,
  settlementUnitVersions,
  settlementUnits,
} from "@/platform/db/schema";
import { CONFLICT_MESSAGE, NOT_FOUND_MESSAGE } from "@/platform/errors";
import { USER } from "@/testing/purchase-fixtures";
import { seedCash, seedOffset, seedOffsetParties } from "@/testing/settlement-fixtures";
import { withRollback } from "@/testing/with-rollback";

import { PostCashInput } from "../rules/cash";
import { SelectOffsetsInput } from "../rules/offsets";
import { defaultSettlementListFilter } from "../rules/settlement-list";
import { noRemainingMessage, SETTLE_COPY, SettlePartnerInput } from "../rules/settle-partner";
import { settlementVersionSnapshot } from "../rules/version-snapshot";
import { readPartnerBalance } from "./cash-state";
import { postCash } from "./post-cash";
import { selectOffsets } from "./select-offsets";
import { setDeliveryStatus } from "./set-delivery-status";
import { listSettlementUnits } from "./settlement-list";
import { settlePartner } from "./settle-partner";
import { voidSettlementUnit } from "./void-settlement-unit";

const TODAY = "2098-12-16";

const unitRow = async (db: Db, id: string) =>
  (await db.select().from(settlementUnits).where(eq(settlementUnits.id, id)))[0];
const lastVersion = async (db: Db, id: string) => {
  const v = (
    await db
      .select()
      .from(settlementUnitVersions)
      .where(eq(settlementUnitVersions.unitId, id))
      .orderBy(asc(settlementUnitVersions.version))
  ).at(-1)!;
  return { ...v, snapshot: settlementVersionSnapshot.parse(v.snapshot) };
};
const deliver = async (db: Db, ids: string[]) => {
  for (const id of ids)
    await setDeliveryStatus(USER, { id, version: (await unitRow(db, id)).version, to: "delivered" }, db);
};
/** 取引先の取り消していない相殺（最新の世代） */
const liveOffsets = (db: Db, partnerId: string) =>
  db
    .select({
      id: offsets.id,
      receivableUnitId: offsets.receivableUnitId,
      payableUnitId: offsets.payableUnitId,
      amount: offsetAmounts.amount,
      offsetDate: offsetAmounts.offsetDate,
      memo: offsetAmounts.memo,
    })
    .from(offsets)
    .innerJoin(offsetAmounts, eq(offsetAmounts.offsetId, offsets.id))
    .where(and(eq(offsets.partnerId, partnerId), eq(offsets.cancelled, false)))
    .orderBy(asc(offsetAmounts.offsetDate), asc(offsetAmounts.amount));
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
const entriesOf = (db: Db, partnerId: string) =>
  db
    .select()
    .from(cashEntries)
    .where(eq(cashEntries.partnerId, partnerId))
    .orderBy(asc(cashEntries.entryDate), asc(cashEntries.amount));
/** その請求／支払への取り消していない充当（入金の id・額・充当日）。額の大きい順 */
const allocationsOf = async (db: Db, unitId: string) =>
  (
    await db
      .select({
        cashEntryId: cashAllocations.cashEntryId,
        amount: cashAllocations.amount,
        allocationDate: cashAllocations.allocationDate,
      })
      .from(cashAllocations)
      .where(and(eq(cashAllocations.settlementUnitId, unitId), eq(cashAllocations.cancelled, false)))
  ).sort((x, y) => y.amount - x.amount);
/** 一覧の入金繰越額（請求） */
const cashCarryoverOf = async (db: Db, partnerId: string, unitId: string) =>
  (
    await listSettlementUnits(
      "receivable",
      { ...defaultSettlementListFilter(TODAY), from: "2098-01-01", partnerId },
      db,
    )
  ).rows.find((r) => r.id === unitId)?.cashCarryover;
const unallocatedOf = async (db: Db, entryId: string) =>
  (await db.select().from(cashEntryBalances).where(eq(cashEntryBalances.cashEntryId, entryId)))[0].unallocatedAmount;

const settle = async (
  db: Db,
  o: {
    partnerId: string;
    receivables?: string[];
    payables?: string[];
    amount: number;
    cashSide?: "receivable" | "payable" | null;
    entryDate?: DateOnly;
    memo?: string | null;
    versions?: Record<string, number>;
  },
) => {
  const picked = async (ids: string[]) =>
    Promise.all(ids.map(async (id) => ({ id, version: o.versions?.[id] ?? (await unitRow(db, id)).version })));
  return settlePartner(
    USER,
    SettlePartnerInput.parse({
      partnerId: o.partnerId,
      receivables: await picked(o.receivables ?? []),
      payables: await picked(o.payables ?? []),
      amount: o.amount,
      cashSide: o.cashSide ?? null,
      entryDate: o.entryDate ?? TODAY,
      memo: o.memo ?? null,
    }),
    db,
  );
};
const post = (db: Db, unitId: string, side: "receivable" | "payable", amount: number) =>
  postCash(USER, PostCashInput.parse({ unitId, side, amount, entryDate: "2098-12-01" }), db);

/** 4c の請求 R1（07-31・3,500）・R2（08-31・11,500） */
const seedR1R2 = async (db: Db) => {
  const s = await seedOffsetParties(db);
  const R1 = await s.receivable("35", { issueDate: "2098-07-31" });
  const R2 = await s.receivable("115", { issueDate: "2098-08-31" });
  return { s, R1, R2 };
};

describe("settlePartner", () => {
  test("4c-1: R1・R2・P1（交付済）を入金 9,000 で精算 → 相殺 R1×P1 3,500・R2×P1 2,500、R2 に入金 9,000、3 件とも決済済み・再交付必要・reclosed", async () => {
    await withRollback(async (db) => {
      const { s, R1, R2 } = await seedR1R2(db);
      const P1 = await s.payable("60", undefined, { issueDate: "2098-08-15" });
      await deliver(db, [R1, R2, P1]);

      const r = await settle(db, {
        partnerId: s.partnerId,
        receivables: [R1, R2],
        payables: [P1],
        amount: 9000,
        cashSide: "receivable",
        memo: "m",
      });

      expect(r).toEqual({
        offsetCount: 2,
        offsetTotal: 6000,
        cash: { side: "receivable", amount: 9000, appliedTotal: 9000 },
        overpay: null,
      });
      const live = await liveOffsets(db, s.partnerId);
      expect(
        live.map(({ receivableUnitId, payableUnitId, amount, offsetDate, memo }) => ({
          receivableUnitId,
          payableUnitId,
          amount,
          offsetDate,
          memo,
        })),
      ).toEqual([
        { receivableUnitId: R2, payableUnitId: P1, amount: 2500, offsetDate: TODAY, memo: "m" },
        { receivableUnitId: R1, payableUnitId: P1, amount: 3500, offsetDate: TODAY, memo: "m" },
      ]);
      const [entry] = await entriesOf(db, s.partnerId);
      expect(await entriesOf(db, s.partnerId)).toHaveLength(1);
      expect(entry).toMatchObject({ side: "receivable", amount: 9000, entryDate: TODAY, memo: "m" });
      expect(await allocationsOf(db, R2)).toEqual([{ cashEntryId: entry.id, amount: 9000, allocationDate: TODAY }]);
      for (const id of [R1, R2, P1]) {
        expect(await unitRow(db, id)).toMatchObject({
          difference: 0,
          cashProgress: "paid",
          deliveryStatus: "needs_redelivery",
        });
        const v = await lastVersion(db, id);
        expect(v.change).toBe("reclosed");
        expect(v.snapshot.offsets?.length).toBe(id === P1 ? 2 : 1);
      }
    });
  });

  test("4c-1 に相殺の余地が残らない R3（交付済・09-30・1,000）を足して入金 10,000 → R3 は入金 1,000 だけで決済済み、交付と version は据え置き", async () => {
    await withRollback(async (db) => {
      const { s, R1, R2 } = await seedR1R2(db);
      const P1 = await s.payable("60", undefined, { issueDate: "2098-08-15" });
      const R3 = await s.receivable("10", { issueDate: "2098-09-30" });
      await deliver(db, [R1, R2, P1, R3]);
      const v3 = (await unitRow(db, R3)).version;

      const r = await settle(db, {
        partnerId: s.partnerId,
        receivables: [R1, R2, R3],
        payables: [P1],
        amount: 10000,
        cashSide: "receivable",
      });

      expect(r).toMatchObject({ offsetCount: 2, offsetTotal: 6000 });
      expect((await liveOffsets(db, s.partnerId)).some((o) => o.receivableUnitId === R3)).toBe(false);
      const [entry] = await entriesOf(db, s.partnerId);
      expect(await allocationsOf(db, R3)).toEqual([{ cashEntryId: entry.id, amount: 1000, allocationDate: TODAY }]);
      expect(await unitRow(db, R3)).toMatchObject({
        difference: 0,
        cashProgress: "paid",
        version: v3,
        deliveryStatus: "delivered",
      });
      expect(await unitRow(db, R2)).toMatchObject({ deliveryStatus: "needs_redelivery" });
    });
  });

  test("4c-2: 08-01 の未充当 1,000、R1・R2（交付済）を入金 12,000 → R1 に 3,500、R2 に 1,000（08-01）と 8,500（今回）、R2 の差額 2,000、未充当 0、交付・version は据え置き", async () => {
    await withRollback(async (db) => {
      const { s, R1, R2 } = await seedR1R2(db);
      const { entryId: U } = await seedCash(db, {
        side: "receivable",
        partnerId: s.partnerId,
        amount: 1000,
        entryDate: "2098-08-01",
      });
      await deliver(db, [R1, R2]);
      const [v1, v2] = [(await unitRow(db, R1)).version, (await unitRow(db, R2)).version];

      const r = await settle(db, {
        partnerId: s.partnerId,
        receivables: [R1, R2],
        amount: 12000,
        cashSide: "receivable",
      });

      expect(r).toEqual({
        offsetCount: 0,
        offsetTotal: 0,
        cash: { side: "receivable", amount: 12000, appliedTotal: 13000 },
        overpay: null,
      });
      const created = (await entriesOf(db, s.partnerId)).find((e) => e.id !== U)!;
      expect(created).toMatchObject({ amount: 12000, entryDate: TODAY });
      expect(await allocationsOf(db, R1)).toEqual([{ cashEntryId: created.id, amount: 3500, allocationDate: TODAY }]);
      expect(await allocationsOf(db, R2)).toEqual([
        { cashEntryId: created.id, amount: 8500, allocationDate: TODAY },
        { cashEntryId: U, amount: 1000, allocationDate: TODAY },
      ]);
      expect(await unitRow(db, R2)).toMatchObject({
        difference: 2000,
        cashProgress: "partial",
        version: v2,
        deliveryStatus: "delivered",
      });
      expect(await unitRow(db, R1)).toMatchObject({
        difference: 0,
        cashProgress: "paid",
        version: v1,
        deliveryStatus: "delivered",
      });
      expect(await cashCarryoverOf(db, s.partnerId, R2)).toBe(1000);
      expect(await readPartnerBalance(db, s.partnerId, "receivable")).toBe(0);
    });
  });

  test("4c-3: 請求 2,000・支払 4,000 を出金 2,000 → 相殺 2,000、支払に出金 2,000、両方決済済み", async () => {
    await withRollback(async (db) => {
      const s = await seedOffsetParties(db);
      const R = await s.receivable("20");
      const P = await s.payable("40");

      const r = await settle(db, {
        partnerId: s.partnerId,
        receivables: [R],
        payables: [P],
        amount: 2000,
        cashSide: "payable",
      });

      expect(r).toEqual({
        offsetCount: 1,
        offsetTotal: 2000,
        cash: { side: "payable", amount: 2000, appliedTotal: 2000 },
        overpay: null,
      });
      expect((await liveOffsets(db, s.partnerId)).map((o) => o.amount)).toEqual([2000]);
      const [entry] = await entriesOf(db, s.partnerId);
      expect(entry).toMatchObject({ side: "payable", amount: 2000 });
      expect(await allocationsOf(db, P)).toEqual([{ cashEntryId: entry.id, amount: 2000, allocationDate: TODAY }]);
      for (const id of [R, P]) expect(await unitRow(db, id)).toMatchObject({ difference: 0, cashProgress: "paid" });
    });
  });

  test("4c-3 を相殺だけ（額 0）→ 相殺 2,000 が 1 本、入出金なし、支払の差額 2,000 のまま、両側に reclosed", async () => {
    await withRollback(async (db) => {
      const s = await seedOffsetParties(db);
      const R = await s.receivable("20");
      const P = await s.payable("40");

      const r = await settle(db, {
        partnerId: s.partnerId,
        receivables: [R],
        payables: [P],
        amount: 0,
        cashSide: null,
      });

      expect(r).toEqual({ offsetCount: 1, offsetTotal: 2000, cash: null, overpay: null });
      expect((await liveOffsets(db, s.partnerId)).map((o) => o.amount)).toEqual([2000]);
      expect(await entriesOf(db, s.partnerId)).toEqual([]);
      expect(await unitRow(db, P)).toMatchObject({ difference: 2000 });
      for (const id of [R, P]) expect((await lastVersion(db, id)).change).toBe("reclosed");
    });
  });

  test("4c-4（Review Focus 2）: U1（08-01・1,000）・U2（11-20・2,000）、日付 10-31・入金 5,000 → R2 に U1 1,000 と今回 1,500、U2 は 2,000 のまま、R2 の差額 9,000", async () => {
    await withRollback(async (db) => {
      const { s, R1, R2 } = await seedR1R2(db);
      const p = { side: "receivable" as const, partnerId: s.partnerId };
      const { entryId: U1 } = await seedCash(db, { ...p, amount: 1000, entryDate: "2098-08-01" });
      const { entryId: U2 } = await seedCash(db, { ...p, amount: 2000, entryDate: "2098-11-20" });

      const r = await settle(db, {
        partnerId: s.partnerId,
        receivables: [R1, R2],
        amount: 5000,
        cashSide: "receivable",
        entryDate: "2098-10-31",
      });

      expect(r.cash).toEqual({ side: "receivable", amount: 5000, appliedTotal: 6000 });
      expect(r.overpay).toBeNull();
      const created = (await entriesOf(db, s.partnerId)).find((e) => e.id !== U1 && e.id !== U2)!;
      expect(await allocationsOf(db, R1)).toEqual([
        { cashEntryId: created.id, amount: 3500, allocationDate: "2098-10-31" },
      ]);
      expect(await allocationsOf(db, R2)).toEqual([
        { cashEntryId: created.id, amount: 1500, allocationDate: "2098-10-31" },
        { cashEntryId: U1, amount: 1000, allocationDate: "2098-10-31" },
      ]);
      expect(await unallocatedOf(db, U2)).toBe(2000);
      expect(await unitRow(db, R2)).toMatchObject({ difference: 9000 });
      expect(await cashCarryoverOf(db, s.partnerId, R2)).toBe(1000);
      expect(await readPartnerBalance(db, s.partnerId, "receivable")).toBe(2000);
    });
  });

  test("4c-5: U1 1,000、入金 2,000 → R1 に 2,000（差額 1,500・partial）、R2 に U1 から 1,000、未充当 0", async () => {
    await withRollback(async (db) => {
      const { s, R1, R2 } = await seedR1R2(db);
      const { entryId: U1 } = await seedCash(db, {
        side: "receivable",
        partnerId: s.partnerId,
        amount: 1000,
        entryDate: "2098-08-01",
      });

      const r = await settle(db, {
        partnerId: s.partnerId,
        receivables: [R1, R2],
        amount: 2000,
        cashSide: "receivable",
      });

      expect(r.cash).toEqual({ side: "receivable", amount: 2000, appliedTotal: 3000 });
      expect(await unitRow(db, R1)).toMatchObject({ difference: 1500, cashProgress: "partial" });
      expect(await allocationsOf(db, R1)).toHaveLength(1);
      expect(await allocationsOf(db, R2)).toEqual([{ cashEntryId: U1, amount: 1000, allocationDate: TODAY }]);
      expect(await unitRow(db, R2)).toMatchObject({ difference: 10500, cashProgress: "partial" });
      expect(await cashCarryoverOf(db, s.partnerId, R2)).toBe(1000);
      expect(await readPartnerBalance(db, s.partnerId, "receivable")).toBe(0);
    });
  });

  for (const withP2 of [false, true])
    test(`4c-6（Review Focus 4）: 既存の R1×P2 3,000、R1・P1${withP2 ? "・P2" : ""} を出金 1,000 → R1×P2 は世代 1 のまま、新しい R1×P1 2,000、P1 に出金 1,000`, async () => {
      await withRollback(async (db) => {
        const s = await seedOffsetParties(db);
        const R1 = await s.receivable("50", { issueDate: "2098-07-31" });
        const P2 = await s.payable("30", undefined, { issueDate: "2098-08-20" });
        const P1 = await s.payable("30", undefined, { issueDate: "2098-08-10" });
        await selectOffsets(
          USER,
          SelectOffsetsInput.parse({
            unitId: R1,
            side: "receivable",
            version: (await unitRow(db, R1)).version,
            picked: [P2],
            memo: "old",
            seenOffsetIds: [],
          }),
          "2098-09-01",
          db,
        );
        const [old] = await liveOffsets(db, s.partnerId);

        const r = await settle(db, {
          partnerId: s.partnerId,
          receivables: [R1],
          payables: withP2 ? [P1, P2] : [P1],
          amount: 1000,
          cashSide: "payable",
        });

        expect(r).toEqual({
          offsetCount: 1,
          offsetTotal: 2000,
          cash: { side: "payable", amount: 1000, appliedTotal: 1000 },
          overpay: null,
        });
        expect(await generations(db, old.id)).toEqual([
          { generation: 1, amount: 3000, offsetDate: "2098-09-01", memo: "old" },
        ]);
        const live = await liveOffsets(db, s.partnerId);
        expect(live).toHaveLength(2);
        expect(live.find((o) => o.payableUnitId === P1)).toMatchObject({ amount: 2000, offsetDate: TODAY });
        const [entry] = await entriesOf(db, s.partnerId);
        expect(await allocationsOf(db, P1)).toEqual([{ cashEntryId: entry.id, amount: 1000, allocationDate: TODAY }]);
        for (const id of [R1, P1]) expect(await unitRow(db, id)).toMatchObject({ difference: 0, cashProgress: "paid" });
      });
    });

  test("Review Focus 3（古い列）: R×P1 1,000 を列なしで → R×P1 は世代 2 の 4,000、新しい R×P2 は 1,000、出金 2,000 は P2 へ", async () => {
    await withRollback(async (db) => {
      const s = await seedOffsetParties(db);
      const R = await s.receivable("50", { issueDate: "2098-07-31" });
      const P1 = await s.payable("40", undefined, { issueDate: "2098-08-10" });
      const P2 = await s.payable("30", undefined, { issueDate: "2098-08-20" });
      const O = await seedOffset(db, {
        partnerId: s.partnerId,
        receivableUnitId: R,
        payableUnitId: P1,
        amount: 1000,
        offsetDate: "2098-09-01",
      });
      // setDeliveryStatus は締め直して古い列を直してしまうので、交付済は列に直に入れる
      await db
        .update(settlementUnits)
        .set({ deliveryStatus: "delivered" })
        .where(inArray(settlementUnits.id, [R, P1]));

      const r = await settle(db, {
        partnerId: s.partnerId,
        receivables: [R],
        payables: [P1, P2],
        amount: 2000,
        cashSide: "payable",
      });

      expect(r).toEqual({
        offsetCount: 1,
        offsetTotal: 1000,
        cash: { side: "payable", amount: 2000, appliedTotal: 2000 },
        overpay: null,
      });
      expect((await generations(db, O)).at(-1)).toMatchObject({ generation: 2, amount: 4000 });
      expect((await liveOffsets(db, s.partnerId)).find((o) => o.payableUnitId === P2)).toMatchObject({
        amount: 1000,
        offsetDate: TODAY,
      });
      const [entry] = await entriesOf(db, s.partnerId);
      expect(await allocationsOf(db, P2)).toEqual([{ cashEntryId: entry.id, amount: 2000, allocationDate: TODAY }]);
      for (const id of [R, P1, P2]) expect(await unitRow(db, id)).toMatchObject({ difference: 0 });
      for (const id of [R, P1]) {
        expect(await unitRow(db, id)).toMatchObject({ deliveryStatus: "needs_redelivery" });
        expect((await lastVersion(db, id)).change).toBe("reclosed");
      }
    });
  });

  test("Review Focus 5: 開いた後の入金で残額が無いと「入金する残額がありません。」で何も書かない。相殺を足して残額が無くなるときも全部戻る", async () => {
    await withRollback(async (db) => {
      const s = await seedOffsetParties(db);
      const R1 = await s.receivable("30");
      const v = (await unitRow(db, R1)).version;
      await post(db, R1, "receivable", 3000);

      await expect(
        settle(db, {
          partnerId: s.partnerId,
          receivables: [R1],
          amount: 3000,
          cashSide: "receivable",
          versions: { [R1]: v },
        }),
      ).rejects.toThrow(noRemainingMessage("receivable"));
      expect(await entriesOf(db, s.partnerId)).toHaveLength(1);
    });

    for (const [posted, ok] of [
      [2000, false],
      [1000, true],
    ] as const) {
      await withRollback(async (db) => {
        const s = await seedOffsetParties(db);
        const R1 = await s.receivable("30");
        const P1 = await s.payable("10");
        await post(db, R1, "receivable", posted);
        const run = settle(db, {
          partnerId: s.partnerId,
          receivables: [R1],
          payables: [P1],
          amount: 3000,
          cashSide: "receivable",
        });
        if (!ok) {
          await expect(run).rejects.toThrow(noRemainingMessage("receivable"));
          expect(await liveOffsets(db, s.partnerId)).toEqual([]);
          expect(await entriesOf(db, s.partnerId)).toHaveLength(1);
          return;
        }
        const r = await run;
        expect((await liveOffsets(db, s.partnerId)).map((o) => o.amount)).toEqual([1000]);
        const created = (await entriesOf(db, s.partnerId)).find((e) => e.amount === 3000)!;
        expect((await allocationsOf(db, R1)).find((a) => a.cashEntryId === created.id)?.amount).toBe(1000);
        expect(r.overpay).toEqual({ side: "receivable", partnerId: s.partnerId, amount: 2000, balance: 2000 });
      });
    }
  });

  test("Review Focus 5（側が入れ替わる）: R1 3,000・P1 2,000 に開いた後の入金 2,500 → 入金 1,000 は「入金する残額がありません。」、相殺も出金も書かない", async () => {
    await withRollback(async (db) => {
      const s = await seedOffsetParties(db);
      const R1 = await s.receivable("30");
      const P1 = await s.payable("20");
      await post(db, R1, "receivable", 2500);

      await expect(
        settle(db, {
          partnerId: s.partnerId,
          receivables: [R1],
          payables: [P1],
          amount: 1000,
          cashSide: "receivable",
        }),
      ).rejects.toThrow(noRemainingMessage("receivable"));
      expect(await liveOffsets(db, s.partnerId)).toEqual([]);
      expect((await entriesOf(db, s.partnerId)).map((e) => e.side)).toEqual(["receivable"]);
    });
  });

  test("何もしない: R1 だけ・額 0、相殺上限 0 の請求と支払・額 0 →「精算する内容がありません。」", async () => {
    await withRollback(async (db) => {
      const s = await seedOffsetParties(db);
      const R1 = await s.receivable("30");
      await expect(settle(db, { partnerId: s.partnerId, receivables: [R1], amount: 0 })).rejects.toThrow(
        SETTLE_COPY.nothing,
      );

      const R2 = await s.receivable("10");
      const P1 = await s.payable("10");
      await post(db, R2, "receivable", 1000);
      await post(db, P1, "payable", 1000);
      await expect(
        settle(db, { partnerId: s.partnerId, receivables: [R2], payables: [P1], amount: 0 }),
      ).rejects.toThrow(SETTLE_COPY.nothing);
      expect(await liveOffsets(db, s.partnerId)).toEqual([]);
    });
  });

  test("止め: version の違い → 衝突。別の取引先の請求・削除した請求・payables に請求の id → not_found。清算重量未確定の支払 → 止める", async () => {
    await withRollback(async (db) => {
      const s = await seedOffsetParties(db);
      const R1 = await s.receivable("30");
      const P1 = await s.payable("10");
      const base = { partnerId: s.partnerId, amount: 1000, cashSide: "receivable" as const };

      await expect(settle(db, { ...base, receivables: [R1], versions: { [R1]: 99 } })).rejects.toThrow(
        CONFLICT_MESSAGE,
      );

      const other = await seedOffsetParties(db);
      const X = await other.receivable("30");
      await expect(settle(db, { ...base, receivables: [R1, X] })).rejects.toThrow(NOT_FOUND_MESSAGE);

      const V = await s.receivable("10");
      await voidSettlementUnit(USER, { id: V, version: (await unitRow(db, V)).version }, db);
      await expect(settle(db, { ...base, receivables: [R1, V] })).rejects.toThrow(NOT_FOUND_MESSAGE);

      await expect(settle(db, { ...base, payables: [R1] })).rejects.toThrow(NOT_FOUND_MESSAGE);
      await expect(settle(db, { ...base, receivables: [P1] })).rejects.toThrow(NOT_FOUND_MESSAGE);

      const W = await s.payable("");
      await expect(settle(db, { ...base, receivables: [R1], payables: [W] })).rejects.toThrow(
        "所属の仕入に清算重量未確定の明細があるため、精算できません。",
      );
      expect(
        await db
          .select()
          .from(cashEntries)
          .where(inArray(cashEntries.partnerId, [s.partnerId, other.partnerId])),
      ).toEqual([]);
    });
  });
});
