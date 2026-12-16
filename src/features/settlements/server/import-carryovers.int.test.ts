// 責務: 繰越の取込（importCarryovers。設計 §4.5・§5.4・§7.5 の 4b、仮決定 8・38・40・41・42）の結合テスト。
//       額は元ごとに再充当した後の差額・元の状態と交付の据え置き・先の再交付必要・全部か無し・相殺の増え方・version と not_found。日付は 2098 年
import { and, asc, eq } from "drizzle-orm";
import { describe, expect, test } from "vitest";

import type { Db } from "@/platform/db/client";
import {
  carryovers,
  offsetGenerations,
  salesDocuments,
  salesLines,
  settlementUnitVersions,
  settlementUnits,
} from "@/platform/db/schema";
import { CONFLICT_MESSAGE, NOT_FOUND_MESSAGE } from "@/platform/errors";
import { CANCEL_MARK } from "@/platform/tx/cancel-mark";
import { runInTransaction } from "@/platform/tx/run-in-transaction";
import { USER } from "@/testing/purchase-fixtures";
import { seedCarryover, seedCash, seedOffset, seedOffsetParties, settlementForm } from "@/testing/settlement-fixtures";
import { withRollback } from "@/testing/with-rollback";

import { PostCashInput } from "../rules/cash";
import { CARRYOVER_COPY, ImportCarryoversInput } from "../rules/carryover";
import { settlementVersionSnapshot } from "../rules/version-snapshot";
import { closeSettlementUnit } from "./close-settlement-unit";
import { importCarryovers } from "./import-carryovers";
import { postCash } from "./post-cash";
import { saveSettlementUnit } from "./save-settlement-unit";
import { setDeliveryStatus } from "./set-delivery-status";
import { voidSettlementUnit } from "./void-settlement-unit";

const TODAY = "2098-09-10";

const unitRow = async (db: Db, id: string) =>
  (await db.select().from(settlementUnits).where(eq(settlementUnits.id, id)))[0];
const lastVersion = async (db: Db, id: string) =>
  (
    await db
      .select({ change: settlementUnitVersions.change, snapshot: settlementUnitVersions.snapshot })
      .from(settlementUnitVersions)
      .where(eq(settlementUnitVersions.unitId, id))
      .orderBy(asc(settlementUnitVersions.version))
  ).at(-1)!;
/** 取り消していない繰越（作った順） */
const liveCarryovers = (db: Db, partnerId: string) =>
  db
    .select({
      fromUnitId: carryovers.fromUnitId,
      toUnitId: carryovers.toUnitId,
      amount: carryovers.amount,
      carryoverDate: carryovers.carryoverDate,
      side: carryovers.side,
    })
    .from(carryovers)
    .where(and(eq(carryovers.partnerId, partnerId), eq(carryovers.cancelled, false)))
    .orderBy(asc(carryovers.createdAt));
const generationAmounts = async (db: Db, offsetId: string) =>
  (
    await db
      .select({ amount: offsetGenerations.amount })
      .from(offsetGenerations)
      .where(eq(offsetGenerations.offsetId, offsetId))
      .orderBy(asc(offsetGenerations.generation))
  ).map((g) => g.amount);
const deliver = async (db: Db, id: string) =>
  setDeliveryStatus(USER, { id, version: (await unitRow(db, id)).version, to: "delivered" }, db);
/** 請求の販売（1 行）の数量を直して伝票から締め直す（清算額 = 数量 × 100） */
async function editSale(db: Db, unitId: string, quantity: string) {
  const [line] = await db
    .select({ id: salesLines.id })
    .from(salesLines)
    .innerJoin(salesDocuments, eq(salesDocuments.id, salesLines.documentId))
    .where(eq(salesDocuments.settlementUnitId, unitId));
  await db
    .update(salesLines)
    .set({ quantity, lineAmount: Number(quantity) * 100 })
    .where(eq(salesLines.id, line.id));
  await runInTransaction(db, USER, (tx) => closeSettlementUnit(tx, unitId, "reclosed"));
}

const run = async (
  db: Db,
  o: { unitId: string; fromUnitIds: string[]; side?: "receivable" | "payable"; version?: number },
) =>
  importCarryovers(
    USER,
    ImportCarryoversInput.parse({
      unitId: o.unitId,
      side: o.side ?? "receivable",
      version: o.version ?? (await unitRow(db, o.unitId)).version,
      fromUnitIds: o.fromUnitIds,
    }),
    TODAY,
    db,
  );
const notCandidate = { code: "rule_violation", message: CARRYOVER_COPY.notCandidate };

describe("importCarryovers", () => {
  test("Carryover_source_requires_earlier_issue_and_no_outgoing（§7.5 の 1 つ目）: A（07-31・3,500・交付済）→ B（08-31・交付済）。繰越 3,500、A は差額 0・決済済み・交付据え置き、B は +3,500・再交付必要", async () => {
    await withRollback(async (db) => {
      const s = await seedOffsetParties(db);
      const A = await s.receivable("35", { issueDate: "2098-07-31" });
      const B = await s.receivable("10", { issueDate: "2098-08-31" });
      await deliver(db, A);
      await deliver(db, B);

      const r = await run(db, { unitId: B, fromUnitIds: [A] });

      expect(await liveCarryovers(db, s.partnerId)).toEqual([
        { fromUnitId: A, toUnitId: B, amount: 3500, carryoverDate: TODAY, side: "receivable" },
      ]);
      expect(await unitRow(db, A)).toMatchObject({
        carryoverAmount: -3500,
        targetAmount: 0,
        difference: 0,
        cashProgress: "paid",
        hasBeenFullySettled: true,
        deliveryStatus: "delivered",
      });
      const a = await lastVersion(db, A);
      expect(a.change).toBe("reclosed");
      expect(settlementVersionSnapshot.parse(a.snapshot).amounts.carryoverAmount).toBe(-3500);
      const b = await unitRow(db, B);
      expect(b).toMatchObject({ carryoverAmount: 3500, targetAmount: 4500, deliveryStatus: "needs_redelivery" });
      expect((await lastVersion(db, B)).change).toBe("reclosed");
      expect(r.version).toBe(b.version);
    });
  });

  test("決済済み（入金で差額 0・旗・交付済）の先 B に A を取り込む → B は差額 > 0・要精算・再交付必要（WinUI SBS:356-366）", async () => {
    await withRollback(async (db) => {
      const s = await seedOffsetParties(db);
      const A = await s.receivable("35", { issueDate: "2098-07-31" });
      const B = await s.receivable("10", { issueDate: "2098-08-31" });
      await postCash(
        USER,
        PostCashInput.parse({ unitId: B, side: "receivable", amount: 1000, entryDate: "2098-09-01" }),
        db,
      );
      await deliver(db, B);
      expect(await unitRow(db, B)).toMatchObject({
        difference: 0,
        cashProgress: "paid",
        hasBeenFullySettled: true,
        needsSettlement: false,
        deliveryStatus: "delivered",
      });

      await run(db, { unitId: B, fromUnitIds: [A] });

      expect(await unitRow(db, B)).toMatchObject({
        difference: 3500,
        needsSettlement: true,
        deliveryStatus: "needs_redelivery",
      });
    });
  });

  test("Carryover_after_partial_cash_shows_partially_carried_over: A（10,000）に 07-15 の入金 3,000 → 繰越 7,000、A は決済済み・交付済のまま", async () => {
    await withRollback(async (db) => {
      const s = await seedOffsetParties(db);
      const A = await s.receivable("100", { issueDate: "2098-07-01" });
      const B = await s.receivable("50", { issueDate: "2098-08-10" });
      await deliver(db, A);
      await seedCash(db, {
        side: "receivable",
        partnerId: s.partnerId,
        amount: 3000,
        entryDate: "2098-07-15",
        unitId: A,
      });

      await run(db, { unitId: B, fromUnitIds: [A] });

      expect((await liveCarryovers(db, s.partnerId)).map((c) => c.amount)).toEqual([7000]);
      expect(await unitRow(db, A)).toMatchObject({ difference: 0, cashProgress: "paid", deliveryStatus: "delivered" });
    });
  });

  test("同じ発行日の元は「繰越の条件を満たしていません。」、繰越 0 本", async () => {
    await withRollback(async (db) => {
      const s = await seedOffsetParties(db);
      const A = await s.receivable("35", { issueDate: "2098-08-31" });
      const B = await s.receivable("10", { issueDate: "2098-08-31" });
      await expect(run(db, { unitId: B, fromUnitIds: [A] })).rejects.toMatchObject(notCandidate);
      expect(await liveCarryovers(db, s.partnerId)).toEqual([]);
    });
  });

  test("全部か無し（仮決定 8）: A2 が入金で差額 0 になってから [A1, A2] → 止まり、繰越 0 本、A1 の列は変わらない", async () => {
    await withRollback(async (db) => {
      const s = await seedOffsetParties(db);
      const A1 = await s.receivable("10", { issueDate: "2098-07-01" });
      const A2 = await s.receivable("20", { issueDate: "2098-07-15" });
      const B = await s.receivable("10", { issueDate: "2098-08-31" });
      await seedCash(db, {
        side: "receivable",
        partnerId: s.partnerId,
        amount: 2000,
        entryDate: "2098-08-01",
        unitId: A2,
      });
      const before = await unitRow(db, A1);

      await expect(run(db, { unitId: B, fromUnitIds: [A1, A2] })).rejects.toMatchObject(notCandidate);

      expect(await liveCarryovers(db, s.partnerId)).toEqual([]);
      expect(await unitRow(db, A1)).toEqual(before);
    });
  });

  test("仮決定 41: 元 2 件と先が同じ支払 P と相殺でつながった形。[A2, A1] → 発行日の順に、元ごとに再充当した後の差額で A1 1,000・A2 4,000", async () => {
    await withRollback(async (db) => {
      const s = await seedOffsetParties(db);
      const P = await s.payable("50");
      const A1 = await s.receivable("30", { issueDate: "2098-07-01" });
      const A2 = await s.receivable("60", { issueDate: "2098-07-15" });
      const B = await s.receivable("10", { issueDate: "2098-08-31" });
      const offset = (receivableUnitId: string, amount: number, offsetDate: string) =>
        seedOffset(db, { partnerId: s.partnerId, receivableUnitId, payableUnitId: P, amount, offsetDate });
      // A1–P は取れるだけ（2,000）より少ない（切替で入った揃い切っていない形）。列は書かない
      const A1P = await offset(A1, 1000, "2098-07-05");
      const A2P = await offset(A2, 2000, "2098-07-20");
      const BP = await offset(B, 1000, "2098-08-31");

      await run(db, { unitId: B, fromUnitIds: [A2, A1] });

      expect((await liveCarryovers(db, s.partnerId)).map((c) => [c.fromUnitId, c.amount])).toEqual([
        [A1, 1000],
        [A2, 4000],
      ]);
      expect(await generationAmounts(db, A1P)).toEqual([1000, 2000]);
      expect(await generationAmounts(db, A2P)).toEqual([2000]);
      expect(await generationAmounts(db, BP)).toEqual([1000]);
      expect(await unitRow(db, B)).toMatchObject({ targetAmount: 5000, difference: 5000 });
      expect(await unitRow(db, A1)).toMatchObject({ difference: 0 });
      expect(await unitRow(db, A2)).toMatchObject({ difference: 0 });
      expect(await unitRow(db, P)).toMatchObject({ offsetAmount: 5000, targetAmount: 0 });
    });
  });

  test("B6: B（3,000）と交付済の P（5,000）の相殺 3,000、A（2,000）を B へ → 相殺 5,000、B の対象額 0、P の対象額 0・再交付必要・reclosed", async () => {
    await withRollback(async (db) => {
      const s = await seedOffsetParties(db);
      const A = await s.receivable("20", { issueDate: "2098-07-31" });
      const B = await s.receivable("30", { issueDate: "2098-08-31" });
      const P = await s.payable("50");
      const BP = await seedOffset(db, {
        partnerId: s.partnerId,
        receivableUnitId: B,
        payableUnitId: P,
        amount: 3000,
        offsetDate: "2098-08-31",
      });
      await deliver(db, P);
      expect(await unitRow(db, P)).toMatchObject({ offsetAmount: 3000, deliveryStatus: "delivered" });

      await run(db, { unitId: B, fromUnitIds: [A] });

      expect((await generationAmounts(db, BP)).at(-1)).toBe(5000);
      expect(await unitRow(db, B)).toMatchObject({ targetAmount: 0 });
      expect(await unitRow(db, P)).toMatchObject({ targetAmount: 0, deliveryStatus: "needs_redelivery" });
      expect((await lastVersion(db, P)).change).toBe("reclosed");
    });
  });

  test("S6_carryover_amount_unchanged_on_destination_decrease: A（3,000）→ B（販売 5,000）の後、B の販売を 2,000 に直す → 繰越 3,000 のまま、B の対象額 5,000", async () => {
    await withRollback(async (db) => {
      const s = await seedOffsetParties(db);
      const A = await s.receivable("30", { issueDate: "2098-07-31" });
      const B = await s.receivable("50", { issueDate: "2098-08-31" });
      await run(db, { unitId: B, fromUnitIds: [A] });

      await editSale(db, B, "20");

      expect((await liveCarryovers(db, s.partnerId)).map((c) => c.amount)).toEqual([3000]);
      expect(await unitRow(db, B)).toMatchObject({ clearingAmount: 2000, targetAmount: 5000 });
    });
  });

  test("Review Focus 3: A（3,000）→ B の後、A の販売を 1,000 に直す → 繰越 3,000 のまま、A の対象額 −2,000・決済済み・差額 −2,000", async () => {
    await withRollback(async (db) => {
      const s = await seedOffsetParties(db);
      const A = await s.receivable("30", { issueDate: "2098-07-31" });
      const B = await s.receivable("50", { issueDate: "2098-08-31" });
      await run(db, { unitId: B, fromUnitIds: [A] });

      await editSale(db, A, "10");

      expect((await liveCarryovers(db, s.partnerId)).map((c) => c.amount)).toEqual([3000]);
      expect(await unitRow(db, A)).toMatchObject({ targetAmount: -2000, cashProgress: "paid", difference: -2000 });
    });
  });

  test("仮決定 38: 清算重量未確定の仕入を持つ支払 B へ A を取り込める", async () => {
    await withRollback(async (db) => {
      const s = await seedOffsetParties(db);
      const A = await s.payable("30", s.partnerId, { issueDate: "2098-07-31" });
      const B = await s.payable("", s.partnerId, { issueDate: "2098-08-31" });

      await run(db, { unitId: B, side: "payable", fromUnitIds: [A] });

      expect(await liveCarryovers(db, s.partnerId)).toEqual([
        { fromUnitId: A, toUnitId: B, amount: 3000, carryoverDate: TODAY, side: "payable" },
      ]);
      expect(await unitRow(db, B)).toMatchObject({ carryoverAmount: 3000 });
    });
  });

  test("仮決定 42: 清算重量未確定の支払 A は「繰越の条件を満たしていません。」", async () => {
    await withRollback(async (db) => {
      const s = await seedOffsetParties(db);
      const A = await s.payable("", s.partnerId, { issueDate: "2098-07-31" });
      const B = await s.payable("10", s.partnerId, { issueDate: "2098-08-31" });
      await expect(run(db, { unitId: B, side: "payable", fromUnitIds: [A] })).rejects.toMatchObject(notCandidate);
      expect(await liveCarryovers(db, s.partnerId)).toEqual([]);
    });
  });

  test("Carryover_sources_are_positive_difference_only: 入金 20,000 の A（10,000）は「繰越の条件を満たしていません。」", async () => {
    await withRollback(async (db) => {
      const s = await seedOffsetParties(db);
      const A = await s.receivable("100", { issueDate: "2098-07-01" });
      const B = await s.receivable("50", { issueDate: "2098-09-01" });
      await seedCash(db, {
        side: "receivable",
        partnerId: s.partnerId,
        amount: 20000,
        entryDate: "2098-07-20",
        unitId: A,
      });
      await expect(run(db, { unitId: B, fromUnitIds: [A] })).rejects.toMatchObject(notCandidate);
      expect(await liveCarryovers(db, s.partnerId)).toEqual([]);
    });
  });

  test("Carryover_rejects_circular_and_duplicate_outgoing・Review Focus 5・2: A → B の後、A を B2 へ → 止まる。B の発行日を A より前に直し（保存は通る）、B を A へ → 止まる。繰越は 1 本", async () => {
    await withRollback(async (db) => {
      const s = await seedOffsetParties(db);
      const A = await s.receivable("30", { issueDate: "2098-06-01" });
      const B = await s.receivable("10", { issueDate: "2098-07-10" });
      const B2 = await s.receivable("10", { issueDate: "2098-07-20" });
      await run(db, { unitId: B, fromUnitIds: [A] });

      await expect(run(db, { unitId: B2, fromUnitIds: [A] })).rejects.toMatchObject(notCandidate);

      const documentIds = (
        await db.select({ id: salesDocuments.id }).from(salesDocuments).where(eq(salesDocuments.settlementUnitId, B))
      ).map((d) => d.id);
      await saveSettlementUnit(
        USER,
        settlementForm({
          side: "receivable",
          partnerId: s.partnerId,
          id: B,
          version: (await unitRow(db, B)).version,
          documentIds,
          issueDate: "2098-05-01",
          renumberConfirmed: true,
        }),
        db,
      );
      expect(await unitRow(db, B)).toMatchObject({ issueDate: "2098-05-01" });
      await expect(run(db, { unitId: A, fromUnitIds: [B] })).rejects.toMatchObject(notCandidate);

      expect(await liveCarryovers(db, s.partnerId)).toEqual([
        { fromUnitId: A, toUnitId: B, amount: 3000, carryoverDate: TODAY, side: "receivable" },
      ]);
    });
  });

  test("取り消した繰越は候補・額に効かない: 取消済みの A → X を持つ A を B へ取り込める（額は A の清算額のまま）", async () => {
    await withRollback(async (db) => {
      const s = await seedOffsetParties(db);
      const A = await s.receivable("30", { issueDate: "2098-07-01" });
      const X = await s.receivable("10", { issueDate: "2098-07-15" });
      const B = await s.receivable("10", { issueDate: "2098-08-31" });
      const old = await seedCarryover(db, {
        partnerId: s.partnerId,
        side: "receivable",
        fromUnitId: A,
        toUnitId: X,
        amount: 1000,
        carryoverDate: "2098-07-20",
      });
      await runInTransaction(db, USER, (tx) =>
        tx
          .update(carryovers)
          .set(CANCEL_MARK)
          .where(and(eq(carryovers.id, old), eq(carryovers.cancelled, false))),
      );

      await run(db, { unitId: B, fromUnitIds: [A] });

      expect(await liveCarryovers(db, s.partnerId)).toEqual([
        { fromUnitId: A, toUnitId: B, amount: 3000, carryoverDate: TODAY, side: "receivable" },
      ]);
    });
  });

  test("削除済みの元は「繰越の条件を満たしていません。」、繰越 0 本", async () => {
    await withRollback(async (db) => {
      const s = await seedOffsetParties(db);
      const A = await s.receivable("30", { issueDate: "2098-07-01" });
      const B = await s.receivable("10", { issueDate: "2098-08-31" });
      await voidSettlementUnit(USER, { id: A, version: 1 }, db);
      await expect(run(db, { unitId: B, fromUnitIds: [A] })).rejects.toMatchObject(notCandidate);
      expect(await liveCarryovers(db, s.partnerId)).toEqual([]);
    });
  });

  test("version の違い → 衝突。削除した先・side 違いの先・無い元の id → not_found。どれも何も書かない", async () => {
    await withRollback(async (db) => {
      const s = await seedOffsetParties(db);
      const A = await s.receivable("30", { issueDate: "2098-07-01" });
      const B = await s.receivable("10", { issueDate: "2098-08-31" });
      const D = await s.receivable("10", { issueDate: "2098-08-31" });

      await expect(run(db, { unitId: B, fromUnitIds: [A], version: 2 })).rejects.toThrow(CONFLICT_MESSAGE);
      await expect(run(db, { unitId: B, side: "payable", fromUnitIds: [A] })).rejects.toThrow(NOT_FOUND_MESSAGE);
      await expect(run(db, { unitId: B, fromUnitIds: [A, crypto.randomUUID()] })).rejects.toThrow(NOT_FOUND_MESSAGE);
      await voidSettlementUnit(USER, { id: D, version: 1 }, db);
      await expect(run(db, { unitId: D, fromUnitIds: [A], version: 1 })).rejects.toThrow(NOT_FOUND_MESSAGE);
      expect(await liveCarryovers(db, s.partnerId)).toEqual([]);
    });
  });
});
