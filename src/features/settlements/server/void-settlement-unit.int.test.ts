// 責務: 請求／支払の削除で相殺・繰越を取消マークにし、繰越の元・先を書き戻す（voidSettlementUnit。設計 §4.9・§5.4・§7.5 の 4b、仮決定 10・24）の結合テスト。
//       行は残る・元は旗が立ったまま要精算で交付据え置き・先は受入が減り超過外しと再交付必要・鎖・相殺の上限が戻る。日付は 2098 年
import { and, asc, eq, inArray } from "drizzle-orm";
import { describe, expect, test } from "vitest";

import type { Db } from "@/platform/db/client";
import {
  carryovers,
  offsetGenerations,
  offsets,
  purchaseDocuments,
  purchaseLines,
  settlementUnitVersions,
  settlementUnits,
} from "@/platform/db/schema";
import { runInTransaction } from "@/platform/tx/run-in-transaction";
import { USER } from "@/testing/purchase-fixtures";
import { seedCarryover, seedCash, seedOffset, seedOffsetParties } from "@/testing/settlement-fixtures";
import { withRollback } from "@/testing/with-rollback";

import { ImportCarryoversInput } from "../rules/carryover";
import { PostCashInput } from "../rules/cash";
import { readPartnerBalance } from "./cash-state";
import { closeSettlementUnit } from "./close-settlement-unit";
import { importCarryovers } from "./import-carryovers";
import { postCash } from "./post-cash";
import { setDeliveryStatus } from "./set-delivery-status";
import { voidSettlementUnit } from "./void-settlement-unit";

const TODAY = "2098-09-10";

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
const carryoverRows = (db: Db, partnerId: string) =>
  db
    .select({
      fromUnitId: carryovers.fromUnitId,
      toUnitId: carryovers.toUnitId,
      cancelled: carryovers.cancelled,
      cancelledAt: carryovers.cancelledAt,
    })
    .from(carryovers)
    .where(eq(carryovers.partnerId, partnerId))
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
const remove = async (db: Db, id: string) =>
  voidSettlementUnit(USER, { id, version: (await unitRow(db, id)).version }, db);
const carry = async (db: Db, to: string, from: string) =>
  importCarryovers(
    USER,
    ImportCarryoversInput.parse({
      unitId: to,
      side: "receivable",
      version: (await unitRow(db, to)).version,
      fromUnitIds: [from],
    }),
    TODAY,
    db,
  );
/** 支払の仕入（1 行）の数量を直して伝票から締め直す（清算額 = 数量 × 100） */
async function editPurchase(db: Db, unitId: string, quantity: string) {
  const [line] = await db
    .select({ id: purchaseLines.id })
    .from(purchaseLines)
    .innerJoin(purchaseDocuments, eq(purchaseDocuments.id, purchaseLines.documentId))
    .where(eq(purchaseDocuments.settlementUnitId, unitId));
  await db
    .update(purchaseLines)
    .set({ quantity, lineAmount: Number(quantity) * 100 })
    .where(eq(purchaseLines.id, line.id));
  await runInTransaction(db, USER, (tx) => closeSettlementUnit(tx, unitId, "reclosed"));
}

describe("voidSettlementUnit（繰越）", () => {
  test("Void_unit_cancels_offset_and_carryover_without_removing_rows・Remove_settlement_cancels_instead_of_deleting: R の相殺 R–P 2,000 と繰越 X → R 500 は取消マークで行が残り、P・X は削除されない", async () => {
    await withRollback(async (db) => {
      const s = await seedOffsetParties(db);
      const R = await s.receivable("100", { issueDate: "2098-08-31" });
      const P = await s.payable("50");
      const X = await s.receivable("10", { issueDate: "2098-07-31" });
      const O = await seedOffset(db, {
        partnerId: s.partnerId,
        receivableUnitId: R,
        payableUnitId: P,
        amount: 2000,
        offsetDate: "2098-08-10",
      });
      const C = await seedCarryover(db, {
        partnerId: s.partnerId,
        side: "receivable",
        fromUnitId: X,
        toUnitId: R,
        amount: 500,
        carryoverDate: "2098-08-10",
      });

      await remove(db, R);

      const [offset] = await db.select().from(offsets).where(eq(offsets.id, O));
      expect(offset).toMatchObject({ cancelled: true });
      expect(offset.cancelledAt).not.toBeNull();
      const [carryover] = await db.select().from(carryovers).where(eq(carryovers.id, C));
      expect(carryover).toMatchObject({ cancelled: true });
      expect(carryover.cancelledAt).not.toBeNull();
      expect(await db.select().from(offsets).where(eq(offsets.partnerId, s.partnerId))).toHaveLength(1);
      expect(await carryoverRows(db, s.partnerId)).toHaveLength(1);
      expect((await unitRow(db, R)).voidedAt).not.toBeNull();
      expect(
        (
          await db
            .select()
            .from(settlementUnits)
            .where(inArray(settlementUnits.id, [P, X]))
        ).map((u) => u.voidedAt),
      ).toEqual([null, null]);
    });
  });

  test("§7.5（B2）: 繰越 A → B 3,500（A は入金なし・交付済）→ B を削除 → A は差額 3,500・未決済・要精算・旗は立ったまま・交付据え置き・reclosed", async () => {
    await withRollback(async (db) => {
      const s = await seedOffsetParties(db);
      const A = await s.receivable("35", { issueDate: "2098-07-31" });
      const B = await s.receivable("10", { issueDate: "2098-08-31" });
      await deliver(db, A);
      await carry(db, B, A);
      expect(await unitRow(db, A)).toMatchObject({ difference: 0, hasBeenFullySettled: true });

      const r = await remove(db, B);

      expect(r).toEqual({ overpay: null });
      expect((await carryoverRows(db, s.partnerId)).map((c) => c.cancelled)).toEqual([true]);
      expect(await unitRow(db, A)).toMatchObject({
        carryoverAmount: 0,
        targetAmount: 3500,
        difference: 3500,
        cashProgress: "unpaid",
        needsSettlement: true,
        hasBeenFullySettled: true,
        deliveryStatus: "delivered",
      });
      expect(await lastChange(db, A)).toBe("reclosed");
    });
  });

  test("§7.5: A（清算額 5,000・入金 1,500）→ B を削除 → A は残額 3,500・要精算", async () => {
    await withRollback(async (db) => {
      const s = await seedOffsetParties(db);
      const A = await s.receivable("50", { issueDate: "2098-07-31" });
      const B = await s.receivable("10", { issueDate: "2098-08-31" });
      await seedCash(db, {
        side: "receivable",
        partnerId: s.partnerId,
        amount: 1500,
        entryDate: "2098-08-05",
        unitId: A,
      });
      await carry(db, B, A);
      expect(await unitRow(db, A)).toMatchObject({ difference: 0 });

      await remove(db, B);

      expect(await unitRow(db, A)).toMatchObject({ difference: 3500, needsSettlement: true, cashProgress: "partial" });
    });
  });

  test("§7.5（B1）: 繰越 A → B 3,500、B（清算額 2,000）に入金 5,000・交付済 → A を削除 → B の対象額 2,000・充当 2,000、未充当 +3,000、B は再交付必要・reclosed。overpay は null", async () => {
    await withRollback(async (db) => {
      const s = await seedOffsetParties(db);
      const A = await s.receivable("35", { issueDate: "2098-07-31" });
      const B = await s.receivable("20", { issueDate: "2098-08-31" });
      await carry(db, B, A);
      await seedCash(db, {
        side: "receivable",
        partnerId: s.partnerId,
        amount: 5000,
        entryDate: "2098-09-11",
        unitId: B,
      });
      await deliver(db, B);
      expect(await unitRow(db, B)).toMatchObject({
        targetAmount: 5500,
        allocatedTotal: 5000,
        deliveryStatus: "delivered",
      });
      const balance = await readPartnerBalance(db, s.partnerId, "receivable");

      const r = await remove(db, A);

      expect(r).toEqual({ overpay: null });
      expect((await carryoverRows(db, s.partnerId)).map((c) => c.cancelled)).toEqual([true]);
      expect(await unitRow(db, B)).toMatchObject({
        carryoverAmount: 0,
        targetAmount: 2000,
        allocatedTotal: 2000,
        difference: 0,
        deliveryStatus: "needs_redelivery",
      });
      expect(await lastChange(db, B)).toBe("reclosed");
      expect(await readPartnerBalance(db, s.partnerId, "receivable")).toBe(balance + 3000);
    });
  });

  test("Review Focus 1: A → B → C で B を削除 → 2 本とも取消、A は要精算・交付据え置き、C は B → C の分だけ繰越が下がり再交付必要", async () => {
    await withRollback(async (db) => {
      const s = await seedOffsetParties(db);
      const A = await s.receivable("35", { issueDate: "2098-06-30" });
      const B = await s.receivable("10", { issueDate: "2098-07-31" });
      const C = await s.receivable("20", { issueDate: "2098-08-31" });
      await deliver(db, A);
      await carry(db, B, A);
      await carry(db, C, B);
      await deliver(db, C);
      expect(await unitRow(db, C)).toMatchObject({ carryoverAmount: 4500, deliveryStatus: "delivered" });

      await remove(db, B);

      expect((await carryoverRows(db, s.partnerId)).map((c) => c.cancelled)).toEqual([true, true]);
      expect(await unitRow(db, A)).toMatchObject({
        difference: 3500,
        needsSettlement: true,
        deliveryStatus: "delivered",
      });
      expect(await unitRow(db, C)).toMatchObject({
        carryoverAmount: 0,
        targetAmount: 2000,
        deliveryStatus: "needs_redelivery",
      });
    });
  });

  test("Review Focus 4: A（10,000）と P（4,000）の相殺 4,000、A を B へ取り込み、A を交付済、P の清算額を 8,000 に → B を削除 → 相殺の世代 8,000、A は再交付必要", async () => {
    await withRollback(async (db) => {
      const s = await seedOffsetParties(db);
      const A = await s.receivable("100", { issueDate: "2098-07-31" });
      const P = await s.payable("40");
      const B = await s.receivable("10", { issueDate: "2098-08-31" });
      const AP = await seedOffset(db, {
        partnerId: s.partnerId,
        receivableUnitId: A,
        payableUnitId: P,
        amount: 4000,
        offsetDate: "2098-07-31",
      });
      await carry(db, B, A);
      await deliver(db, A);
      await editPurchase(db, P, "80");
      expect(await unitRow(db, P)).toMatchObject({ clearingAmount: 8000 });
      expect(await generationAmounts(db, AP)).toEqual([4000]);
      expect(await unitRow(db, A)).toMatchObject({ offsetAmount: 4000, deliveryStatus: "delivered" });

      await remove(db, B);

      expect((await generationAmounts(db, AP)).at(-1)).toBe(8000);
      expect(await unitRow(db, A)).toMatchObject({ offsetAmount: 8000, deliveryStatus: "needs_redelivery" });
      expect(
        await db
          .select({ id: carryovers.id })
          .from(carryovers)
          .where(and(eq(carryovers.partnerId, s.partnerId), eq(carryovers.cancelled, false))),
      ).toEqual([]);
    });
  });

  test("繰越 A → B の後に B を削除 → 要精算に戻った A を別の先 C へもう一度取り込める（生きた 1 本・取消 1 本、A は差額 0・決済済み）", async () => {
    await withRollback(async (db) => {
      const s = await seedOffsetParties(db);
      const A = await s.receivable("35", { issueDate: "2098-07-31" });
      const B = await s.receivable("10", { issueDate: "2098-08-31" });
      const C = await s.receivable("20", { issueDate: "2098-08-31" });
      await carry(db, B, A);
      await remove(db, B);
      expect(await unitRow(db, A)).toMatchObject({ difference: 3500, needsSettlement: true });

      await carry(db, C, A);

      const rows = await carryoverRows(db, s.partnerId);
      expect(rows.map(({ fromUnitId, toUnitId, cancelled }) => ({ fromUnitId, toUnitId, cancelled }))).toEqual([
        { fromUnitId: A, toUnitId: B, cancelled: true },
        { fromUnitId: A, toUnitId: C, cancelled: false },
      ]);
      expect(await unitRow(db, A)).toMatchObject({ difference: 0, cashProgress: "paid", needsSettlement: false });
      expect(await unitRow(db, C)).toMatchObject({ carryoverAmount: 3500, targetAmount: 5500 });
    });
  });

  test("繰越 A → B の後に B を削除 → A に残額ちょうど 3,500 を入金できる（差額 0・paid・要精算でない）", async () => {
    await withRollback(async (db) => {
      const s = await seedOffsetParties(db);
      const A = await s.receivable("35", { issueDate: "2098-07-31" });
      const B = await s.receivable("10", { issueDate: "2098-08-31" });
      await carry(db, B, A);
      await remove(db, B);

      await postCash(USER, PostCashInput.parse({ unitId: A, side: "receivable", amount: 3500, entryDate: TODAY }), db);

      expect(await unitRow(db, A)).toMatchObject({
        allocatedTotal: 3500,
        difference: 0,
        cashProgress: "paid",
        needsSettlement: false,
      });
    });
  });

  test("鎖 A → B → C で元 A を削除 → A → B だけ取消、B → C は生きたまま。B は受入が消えて対象額 1,000 − 4,500 = −3,500・再交付必要、C は変わらない", async () => {
    await withRollback(async (db) => {
      const s = await seedOffsetParties(db);
      const A = await s.receivable("35", { issueDate: "2098-06-30" });
      const B = await s.receivable("10", { issueDate: "2098-07-31" });
      const C = await s.receivable("20", { issueDate: "2098-08-31" });
      await carry(db, B, A);
      await carry(db, C, B);
      await deliver(db, B);
      const cBefore = await unitRow(db, C);
      expect(cBefore).toMatchObject({ carryoverAmount: 4500, targetAmount: 6500 });

      await remove(db, A);

      const rows = await carryoverRows(db, s.partnerId);
      expect(rows.map(({ fromUnitId, cancelled }) => ({ fromUnitId, cancelled }))).toEqual([
        { fromUnitId: A, cancelled: true },
        { fromUnitId: B, cancelled: false },
      ]);
      expect(await unitRow(db, B)).toMatchObject({
        carryoverAmount: -4500,
        targetAmount: -3500,
        difference: -3500,
        deliveryStatus: "needs_redelivery",
      });
      expect(await unitRow(db, C)).toEqual(cBefore);
    });
  });
});
