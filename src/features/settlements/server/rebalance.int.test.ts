// 責務: 締め直しと再充当（closeSettlementUnit・rebalanceAndWrite）の結合テスト（設計 §5.3・§7.5 の 4a）。相殺の世代・相手の締め直し・交付・削除・取引先の変更の止め・大きい成分・超過外し。日付は 2098 年
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { describe, expect, test } from "vitest";

import { savePurchase } from "@/features/purchases";
import type { Db } from "@/platform/db/client";
import {
  carryovers,
  cashAllocations,
  offsetAmounts,
  offsetGenerations,
  offsets,
  salesLines,
  settlementUnitVersions,
  settlementUnits,
} from "@/platform/db/schema";
import { runInTransaction } from "@/platform/tx/run-in-transaction";
import { insertSale, lineForm, purchaseForm, seedCategory, seedPartner, USER } from "@/testing/purchase-fixtures";
import { seedCash, seedOffset, settlementForm } from "@/testing/settlement-fixtures";
import { withRollback } from "@/testing/with-rollback";

import { offsetCapacity } from "../rules/offsets";
import { settlementVersionSnapshot } from "../rules/version-snapshot";
import { closeSettlementUnit } from "./close-settlement-unit";
import { headerOf } from "./unit-snapshot";
import { saveSettlementUnit } from "./save-settlement-unit";
import { setDeliveryStatus } from "./set-delivery-status";
import { voidSettlementUnit } from "./void-settlement-unit";

const DATE = "2098-01-31";

const unitRow = async (db: Db, id: string) =>
  (await db.select().from(settlementUnits).where(eq(settlementUnits.id, id)))[0];
const versions = (db: Db, id: string) =>
  db
    .select()
    .from(settlementUnitVersions)
    .where(eq(settlementUnitVersions.unitId, id))
    .orderBy(asc(settlementUnitVersions.version));
const lastVersion = async (db: Db, id: string) => {
  const v = (await versions(db, id)).at(-1)!;
  return { ...v, snapshot: settlementVersionSnapshot.parse(v.snapshot) };
};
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
const reclose = (db: Db, id: string) => runInTransaction(db, USER, (tx) => closeSettlementUnit(tx, id, "reclosed"));

/** 同じ取引先（得意先かつ仕入先）の請求 R（販売 1 件・清算額 = 販売の数量 × 100）と支払 P（仕入 1 件・清算額 = 仕入の数量 × 100）。どちらも内税 */
async function pair(db: Db, o: { sale?: string; purchase?: string } = {}) {
  const c = await seedCategory(db);
  const partnerId = await seedPartner(db, { isCustomer: true });
  const [saleLineId] = await insertSale(
    db,
    { documentNumber: `S-209801-${crypto.randomUUID().slice(0, 8)}`, salesDate: "2098-01-05", customerId: partnerId },
    [{ specId: c.specId, sourcePartnerId: null, quantity: o.sale ?? "100", unitPriceTaxMode: "inclusive" }],
  );
  const [sale] = await db
    .select({ documentId: salesLines.documentId })
    .from(salesLines)
    .where(eq(salesLines.id, saleLineId));
  const purchase = (quantity: string, id: string | null = null, version: number | null = null) =>
    purchaseForm({
      categoryId: c.categoryId,
      partnerId,
      purchaseDate: "2098-01-10",
      id,
      version,
      lines: [lineForm({ specId: c.specId, quantity, unitPrice: "100", unitPriceTaxMode: "inclusive" })],
    });
  const p = await savePurchase(USER, purchase(o.purchase ?? "40"), db);
  const rForm = (x: Partial<Parameters<typeof settlementForm>[0]> = {}) =>
    settlementForm({ side: "receivable", partnerId, documentIds: [sale.documentId], issueDate: DATE, ...x });
  const R = (await saveSettlementUnit(USER, rForm(), db)).id;
  const P = (
    await saveSettlementUnit(
      USER,
      settlementForm({ side: "payable", partnerId, documentIds: [p.id], issueDate: DATE }),
      db,
    )
  ).id;
  let purchaseVersion = 1;
  /** P の仕入の数量を変えて保存する（伝票からの締め直し） */
  const editPurchase = async (quantity: string) => {
    await savePurchase(USER, purchase(quantity, p.id, purchaseVersion), db);
    purchaseVersion++;
  };
  const offset = (amount: number) =>
    seedOffset(db, {
      partnerId,
      receivableUnitId: R,
      payableUnitId: P,
      amount,
      offsetDate: "2098-02-10",
      memo: "相殺メモ",
    });
  return { c, partnerId, saleLineId, R, P, rForm, editPurchase, offset };
}

/** 相殺 R–P 4,000 を入れ、R・P を交付済にする（交付の切替の締め直しで列もそろう）。R v2・P v3 */
async function deliveredPair(db: Db) {
  const x = await pair(db);
  const O = await x.offset(4000);
  await setDeliveryStatus(USER, { id: x.R, version: 1, to: "delivered" }, db);
  await setDeliveryStatus(USER, { id: x.P, version: 2, to: "delivered" }, db);
  expect(await unitRow(db, x.R)).toMatchObject({
    version: 2,
    clearingAmount: 10000,
    offsetAmount: 4000,
    targetAmount: 6000,
    deliveryStatus: "delivered",
  });
  expect(await unitRow(db, x.P)).toMatchObject({
    version: 3,
    clearingAmount: 4000,
    offsetAmount: 4000,
    targetAmount: 0,
    deliveryStatus: "delivered",
  });
  return { ...x, O };
}

/** 清算額 1,000 の請求／支払を n 件、行と版 1（header・amounts・taxBuckets だけの旧の形）を直接入れる（大きい成分の種を速く作る） */
async function insertUnits(db: Db, side: "receivable" | "payable", partnerId: string, n: number) {
  const rows = await db
    .insert(settlementUnits)
    .values(
      Array.from({ length: n }, () => ({
        side,
        unitNumber: `T-${crypto.randomUUID()}`,
        partnerId,
        name: "鎖",
        transferDueDate: side === "receivable" ? DATE : null,
        issueDate: DATE,
        clearingAmount: 1000,
        targetAmount: 1000,
        difference: 1000,
      })),
    )
    .returning();
  await db.insert(settlementUnitVersions).values(
    rows.map((u) => ({
      unitId: u.id,
      version: 1,
      change: "created" as const,
      snapshot: {
        format: 1,
        header: headerOf(u),
        amounts: {
          documentsTotal: 1000,
          adjustmentsTotal: 0,
          taxTotal: 0,
          clearingAmount: 1000,
          offsetAmount: 0,
          carryoverAmount: 0,
          targetAmount: 1000,
          amountUnconfirmed: false,
        },
        taxBuckets: [],
      },
    })),
  );
  return rows.map((u) => u.id);
}

/** 請求／支払ごとの 相殺合計（取り消していない・削除していない相手どうし）と 相殺上限（列の清算額・取り消していない繰越・取り消していない充当） */
async function offsetSums(db: Db, unitIds: string[]) {
  const live = await db
    .select({ r: offsets.receivableUnitId, p: offsets.payableUnitId, amount: offsetAmounts.amount })
    .from(offsets)
    .innerJoin(offsetAmounts, eq(offsetAmounts.offsetId, offsets.id))
    .where(and(eq(offsets.cancelled, false), inArray(offsets.receivableUnitId, unitIds)));
  const allocated = await db
    .select({ unitId: cashAllocations.settlementUnitId, total: sql<number>`sum(${cashAllocations.amount})::int` })
    .from(cashAllocations)
    .where(and(eq(cashAllocations.cancelled, false), inArray(cashAllocations.settlementUnitId, unitIds)))
    .groupBy(cashAllocations.settlementUnitId);
  const rows = await db.select().from(settlementUnits).where(inArray(settlementUnits.id, unitIds));
  return rows.map((u) => ({
    id: u.id,
    column: u.offsetAmount,
    sum: live.filter((o) => o.r === u.id || o.p === u.id).reduce((s, o) => s + o.amount, 0),
    capacity: offsetCapacity({
      clearingAmount: u.clearingAmount,
      carryover: u.carryoverAmount,
      allocatedTotal: allocated.find((a) => a.unitId === u.id)?.total ?? 0,
    }),
  }));
}

describe("締め直しと再充当", () => {
  test("Offset_generation_keeps_original_entry_amount: P の仕入を減らすと相殺に世代 2（2,500）、世代 1 は 4,000 のまま。R は reclosed で対象額 7,500・再交付必要。戻すと世代 3 が 4,000", async () => {
    await withRollback(async (db) => {
      const x = await deliveredPair(db);
      await x.editPurchase("25");

      expect(await generations(db, x.O)).toEqual([
        { generation: 1, amount: 4000, offsetDate: "2098-02-10", memo: "相殺メモ" },
        { generation: 2, amount: 2500, offsetDate: "2098-02-10", memo: "相殺メモ" },
      ]);
      expect(await unitRow(db, x.P)).toMatchObject({ clearingAmount: 2500, offsetAmount: 2500, targetAmount: 0 });
      expect(await unitRow(db, x.R)).toMatchObject({
        version: 3,
        clearingAmount: 10000,
        offsetAmount: 2500,
        targetAmount: 7500,
        difference: 7500,
        deliveryStatus: "needs_redelivery",
      });
      const v = await lastVersion(db, x.R);
      expect(v).toMatchObject({ version: 3, change: "reclosed" });
      expect(v.snapshot.offsets).toEqual([{ offsetId: x.O, amount: 2500 }]);
      expect(v.snapshot.amounts).toMatchObject({ clearingAmount: 10000, offsetAmount: 2500, targetAmount: 7500 });
      expect(v.snapshot.header.deliveryStatus).toBe("needs_redelivery");
      expect((await lastVersion(db, x.P)).snapshot.offsets).toEqual([{ offsetId: x.O, amount: 2500 }]);

      await x.editPurchase("40");
      expect((await generations(db, x.O)).map((g) => [g.generation, g.amount])).toEqual([
        [1, 4000],
        [2, 2500],
        [3, 4000],
      ]);
      expect(await unitRow(db, x.R)).toMatchObject({ version: 4, offsetAmount: 4000, targetAmount: 6000 });
    });
  });

  test("印字に出る額が変わらない保存では、相手の version・版・交付も、自分の交付も変わらない", async () => {
    await withRollback(async (db) => {
      const x = await deliveredPair(db);
      const before = await unitRow(db, x.P);
      const pVersions = (await versions(db, x.P)).length;
      const r = await saveSettlementUnit(USER, x.rForm({ id: x.R, version: 2 }), db);
      expect(r.version).toBe(3);
      expect(await unitRow(db, x.R)).toMatchObject({ offsetAmount: 4000, deliveryStatus: "delivered" });
      expect(await unitRow(db, x.P)).toEqual(before);
      expect(await versions(db, x.P)).toHaveLength(pVersions);
      expect(await generations(db, x.O)).toHaveLength(1);
    });
  });

  test("相殺のある請求の保存も伝票からの締め直しも「まだ直せません」で止まらない", async () => {
    await withRollback(async (db) => {
      const x = await deliveredPair(db);
      await saveSettlementUnit(USER, x.rForm({ id: x.R, version: 2, name: "名称を変えた" }), db);
      expect(await reclose(db, x.R)).toEqual({ version: 4, overpay: null });
      expect(await unitRow(db, x.R)).toMatchObject({ name: "名称を変えた", offsetAmount: 4000, targetAmount: 6000 });
    });
  });

  test("繰越のある請求の保存は通り、対象額に繰越が入る。繰越のある請求の削除は今の文言で止まる", async () => {
    await withRollback(async (db) => {
      const x = await pair(db);
      const other = await saveSettlementUnit(
        USER,
        settlementForm({ side: "receivable", partnerId: x.partnerId, issueDate: DATE }),
        db,
      );
      await db.insert(carryovers).values({
        partnerId: x.partnerId,
        side: "receivable",
        fromUnitId: other.id,
        toUnitId: x.R,
        amount: 100,
        carryoverDate: "2098-02-01",
      });
      await saveSettlementUnit(USER, x.rForm({ id: x.R, version: 1 }), db);
      expect(await unitRow(db, x.R)).toMatchObject({ version: 2, carryoverAmount: 100, targetAmount: 10100 });
      expect((await lastVersion(db, x.R)).snapshot.amounts).toMatchObject({
        carryoverAmount: 100,
        targetAmount: 10100,
      });
      await expect(voidSettlementUnit(USER, { id: x.R, version: 2 }, db)).rejects.toThrow(
        "相殺・繰越のある請求は、まだ直せません。",
      );
    });
  });

  test("削除: 相殺のある P を消すと、相殺は取消マークで残り、R は対象額 10,000・reclosed・再交付必要", async () => {
    await withRollback(async (db) => {
      const x = await deliveredPair(db);
      await voidSettlementUnit(USER, { id: x.P, version: 3 }, db);
      expect(await db.select().from(offsets).where(eq(offsets.id, x.O))).toEqual([
        expect.objectContaining({ cancelled: true }),
      ]);
      expect(await unitRow(db, x.R)).toMatchObject({
        version: 3,
        offsetAmount: 0,
        targetAmount: 10000,
        deliveryStatus: "needs_redelivery",
      });
      const v = await lastVersion(db, x.R);
      expect(v).toMatchObject({ version: 3, change: "reclosed" });
      expect(v.snapshot.offsets).toEqual([]);
      expect((await lastVersion(db, x.P)).change).toBe("voided");
    });
  });

  test("相殺のある請求は得意先を変えられない", async () => {
    await withRollback(async (db) => {
      const x = await deliveredPair(db);
      const other = await seedPartner(db, { isSupplier: false, isCustomer: true });
      await expect(
        saveSettlementUnit(USER, x.rForm({ id: x.R, version: 2, partnerId: other, documentIds: [] }), db),
      ).rejects.toThrow("入金・相殺・繰越のある請求は、得意先を変えられません。");
    });
  });

  test("Review Focus 1: 同じ取引先の請求 15・支払 15 を相殺で 1 本の鎖にし、1 件の仕入を減額して締め直すと、どの請求／支払でも 相殺合計 ≤ 相殺上限", async () => {
    await withRollback(async (db) => {
      const x = await pair(db, { sale: "10", purchase: "10" });
      // R1–P1–R2–P2–…–R15–P15（各 500）。P8 だけが仕入の支払、ほかは行と版 1 を直接入れる（清算額はどれも 1,000）
      const rs = [x.R, ...(await insertUnits(db, "receivable", x.partnerId, 14))];
      const others = await insertUnits(db, "payable", x.partnerId, 14);
      const ps = [...others.slice(0, 7), x.P, ...others.slice(7)];
      const links = rs.flatMap((r, i) => [[r, ps[i]], ...(i < 14 ? [[rs[i + 1], ps[i]]] : [])]);
      const ids = await db
        .insert(offsets)
        .values(
          links.map(([r, p]) => ({
            partnerId: x.partnerId,
            receivableUnitId: r,
            payableUnitId: p,
            offsetDate: "2098-02-10",
          })),
        )
        .returning({ id: offsets.id });
      await db
        .insert(offsetGenerations)
        .values(ids.map(({ id }) => ({ offsetId: id, generation: 1, amount: 500, offsetDate: "2098-02-10" })));

      const started = performance.now();
      await x.editPurchase("4");
      console.log(`15×15 の鎖の締め直し: ${Math.round(performance.now() - started)} ms`);

      const all = [...rs, ...ps];
      const sums = await offsetSums(db, all);
      expect(sums).toHaveLength(30);
      for (const s of sums) {
        expect(s.sum).toBeLessThanOrEqual(s.capacity);
        expect(s.column).toBe(s.sum);
      }
      expect(sums.find((s) => s.id === x.P)).toMatchObject({ capacity: 400 });
      // 旧の形の版（中身を持たない）の相手には offsets を足さない
      const old = (await versions(db, others[0])).at(-1)!;
      expect(old).toMatchObject({ version: 2, change: "reclosed" });
      expect(Object.keys(old.snapshot as object)).not.toContain("offsets");
      const row = await unitRow(db, others[0]);
      expect(old.snapshot).toMatchObject({
        amounts: { offsetAmount: row.offsetAmount, targetAmount: row.targetAmount },
      });
    });
  });

  test("トークンなしの締め直しは created だけ（型を外して呼んでも止まる）", async () => {
    await withRollback(async (db) => {
      const x = await pair(db);
      await expect(
        runInTransaction(db, USER, (tx) =>
          closeSettlementUnit(tx, x.R, "updated", { version: 2, scope: null } as unknown as Parameters<
            typeof closeSettlementUnit
          >[3]),
        ),
      ).rejects.toThrow("トークンなしで締め直せるのは");
    });
  });

  test("Review Focus 5: 相殺上限を超える相殺のある R の交付だけを切り替えると、相殺に世代 2,500、P に reclosed、R は updated で交付は清算 1 のまま", async () => {
    await withRollback(async (db) => {
      const x = await pair(db, { purchase: "25" });
      const O = await x.offset(4000);
      await setDeliveryStatus(USER, { id: x.R, version: 1, to: "delivered" }, db);
      expect((await generations(db, O)).map((g) => g.amount)).toEqual([4000, 2500]);
      expect(await lastVersion(db, x.P)).toMatchObject({ version: 2, change: "reclosed" });
      expect(await unitRow(db, x.P)).toMatchObject({ offsetAmount: 2500, targetAmount: 0 });
      expect(await lastVersion(db, x.R)).toMatchObject({ version: 2, change: "updated" });
      expect(await unitRow(db, x.R)).toMatchObject({
        offsetAmount: 2500,
        targetAmount: 7500,
        deliveryStatus: "delivered",
      });
    });
  });

  test("超過外し: 入金のある R の清算額が充当累計を下回ると、相殺は 0 になり、残りの超過だけ外れる。終わりの充当で 相殺合計 ≤ 相殺上限、もう一度締めても変わらない", async () => {
    await withRollback(async (db) => {
      const x = await pair(db);
      await seedCash(db, {
        side: "receivable",
        partnerId: x.partnerId,
        amount: 6000,
        entryDate: "2098-02-01",
        unitId: x.R,
      });
      const O = await x.offset(4000);
      await reclose(db, x.R);
      expect(await unitRow(db, x.R)).toMatchObject({ offsetAmount: 4000, targetAmount: 6000, allocatedTotal: 6000 });

      await db.update(salesLines).set({ quantity: "50", lineAmount: 5000 }).where(eq(salesLines.id, x.saleLineId));
      const r = await reclose(db, x.R);
      expect(r.overpay).toMatchObject({ amount: 1000 });
      expect((await generations(db, O)).map((g) => g.amount)).toEqual([4000, 0]);
      expect(await unitRow(db, x.R)).toMatchObject({
        clearingAmount: 5000,
        offsetAmount: 0,
        targetAmount: 5000,
        allocatedTotal: 5000,
        difference: 0,
      });
      expect(await unitRow(db, x.P)).toMatchObject({ offsetAmount: 0, targetAmount: 4000 });
      for (const s of await offsetSums(db, [x.R, x.P])) expect(s.sum).toBeLessThanOrEqual(s.capacity);
      expect((await offsetSums(db, [x.R])).at(0)).toMatchObject({ sum: 0, capacity: 0 });

      const pBefore = await unitRow(db, x.P);
      expect((await reclose(db, x.R)).overpay).toBeNull();
      expect(await generations(db, O)).toHaveLength(2);
      expect(await unitRow(db, x.P)).toEqual(pBefore);
      expect(await unitRow(db, x.R)).toMatchObject({ offsetAmount: 0, targetAmount: 5000, allocatedTotal: 5000 });
    });
  });
});
