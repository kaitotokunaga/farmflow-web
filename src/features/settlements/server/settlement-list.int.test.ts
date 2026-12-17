// 責務: 請求／支払の一覧の読み出し（絞り込み・並び・未確定）とサマリを実 Postgres で確かめる。日付は他のテストと重ならない 2093-01・02・03
import { eq } from "drizzle-orm";
import { describe, expect, test } from "vitest";

import { ALL_PERIOD, summaryText } from "@/core/list-query";
import type { DateOnly } from "@/core/primitives";
import type { Db } from "@/platform/db/client";
import { roundingRules, settlementUnits } from "@/platform/db/schema";
import { seedCategory, seedPartner, USER } from "@/testing/purchase-fixtures";
import { seedPurchaseLine } from "@/testing/sales-fixtures";
import { seedCash, seedInvoices, seedPurchase, settlementForm } from "@/testing/settlement-fixtures";
import { withRollback } from "@/testing/with-rollback";

import { defaultSettlementListFilter, type SettlementListFilter } from "../rules/settlement-list";
import { saveSettlementUnit } from "./save-settlement-unit";
import {
  countSettlementUnitsByStatus,
  getSettlementSummary,
  listSettlementPartners,
  listSettlementUnits,
} from "./settlement-list";
import { voidSettlementUnit } from "./void-settlement-unit";

const TODAY = "2093-03-20" as DateOnly;
const filter = (o: Partial<SettlementListFilter> = {}): SettlementListFilter => ({
  ...defaultSettlementListFilter(TODAY),
  ...o,
});

/** 支払 4 件: 2093-03 に 外税 3000 の仕入入り・未確定の仕入入り・取引なし（0 円）、2093-02 に 外税 1000。ほかに取り消した支払 */
async function setup(db: Db) {
  await db.insert(roundingRules).values({ target: "payable", method: "floor", effectiveFrom: "2093-01-01" });
  const c = await seedCategory(db);
  const weight = await seedCategory(db, { pricingMode: "weight_settlement" });
  const partnerId = await seedPartner(db);
  const save = (issueDate: string, documentIds: string[], o: { internalMemo?: string; memo?: string } = {}) =>
    saveSettlementUnit(USER, settlementForm({ side: "payable", partnerId, issueDate, documentIds, ...o }), db);

  const p1 = await seedPurchase(db, c, { partnerId, quantity: "30" });
  const confirmed = await save("2093-03-05", [p1.id], { internalMemo: "ないぶのめも", memo: "めも" });
  const un = await seedPurchaseLine(db, weight, { gross: "100", date: "2093-03-01", partnerId });
  const unconfirmed = await save("2093-03-10", [un.purchaseDocumentId]);
  const empty = await save("2093-03-15", []);
  const p2 = await seedPurchase(db, c, { partnerId, quantity: "10" });
  const prev = await save("2093-02-10", [p2.id]);
  const voided = await save("2093-03-18", []);
  await voidSettlementUnit(USER, { id: voided.id, version: 1 }, db);
  await db
    .update(settlementUnits)
    .set({ deliveryStatus: "needs_redelivery" })
    .where(eq(settlementUnits.id, confirmed.id));
  return { partnerId, confirmed, unconfirmed, empty, prev };
}

const ids = (r: { rows: { id: string }[] }) => r.rows.map((x) => x.id);

describe("listSettlementUnits", () => {
  test("当月の条件で発行日の降順。未確定の行は amountUnconfirmed、取り消したものは出ない", async () => {
    await withRollback(async (db) => {
      const s = await setup(db);
      const r = await listSettlementUnits("payable", filter(), db);
      expect(ids(r)).toEqual([s.empty.id, s.unconfirmed.id, s.confirmed.id]);
      expect(r.hasNext).toBe(false);
      expect(r.rows.map((x) => x.amountUnconfirmed)).toEqual([false, true, false]);
      expect(r.rows.map((x) => x.cashProgress)).toEqual(["paid", "unpaid", "unpaid"]);
      expect(r.rows[2]).toMatchObject({
        unitNumber: s.confirmed.unitNumber,
        issueDate: "2093-03-05",
        memo: "めも",
        targetAmount: 3300,
        difference: 3300,
        deliveryStatus: "needs_redelivery",
        needsSettlement: false,
      });
      expect(await listSettlementUnits("receivable", filter(), db)).toEqual({ rows: [], hasNext: false });
    });
  });

  test("決済ステータス・交付ステータス・キーワード・取引先で絞る", async () => {
    await withRollback(async (db) => {
      const s = await setup(db);
      const by = (o: Partial<SettlementListFilter>) => listSettlementUnits("payable", filter(o), db).then(ids);
      expect(await by({ status: "paid" })).toEqual([s.empty.id]);
      expect(await by({ status: "open" })).toEqual([s.unconfirmed.id, s.confirmed.id]);
      expect(await by({ status: "needs_redelivery" })).toEqual([s.confirmed.id]);
      expect(await by({ status: "needs_settlement" })).toEqual([]);
      expect(await by({ q: "ないぶ" })).toEqual([s.confirmed.id]);
      expect(await by({ q: s.prev.unitNumber, from: "2093-01-01" })).toEqual([s.prev.id]);
      expect(await by({ partnerId: await seedPartner(db) })).toEqual([]);
    });
  });
});

describe("countSettlementUnitsByStatus", () => {
  test("要精算・未交付・再交付必要を数える。取消済みと反対側は数えず、一覧（全期間）の件数と同じ", async () => {
    await withRollback(async (db) => {
      await db.insert(roundingRules).values([
        { target: "receivable", method: "floor", effectiveFrom: "2093-01-01" },
        { target: "payable", method: "floor", effectiveFrom: "2093-01-01" },
      ]);
      const partnerId = await seedPartner(db, { isCustomer: true });
      const make = async (
        side: "receivable" | "payable",
        day: string,
        set: Partial<typeof settlementUnits.$inferInsert> = {},
      ) => {
        const u = await saveSettlementUnit(
          USER,
          settlementForm({ side, partnerId, issueDate: `2093-03-${day}`, documentIds: [] }),
          db,
        );
        await db
          .update(settlementUnits)
          .set({ deliveryStatus: "delivered", needsSettlement: false, ...set })
          .where(eq(settlementUnits.id, u.id));
        return u;
      };
      await make("receivable", "01", { needsSettlement: true });
      await make("receivable", "02", { deliveryStatus: "undelivered" });
      await make("receivable", "03", { deliveryStatus: "undelivered" });
      await make("receivable", "04", { deliveryStatus: "needs_redelivery" });
      const voided = await make("receivable", "05", { deliveryStatus: "undelivered" });
      await voidSettlementUnit(USER, { id: voided.id, version: 1 }, db);
      await make("payable", "06", { deliveryStatus: "undelivered" });

      const expected = { needsSettlement: 1, undelivered: 2, needsRedelivery: 1 };
      expect(await countSettlementUnitsByStatus("receivable", db)).toEqual(expected);
      const listed = (status: SettlementListFilter["status"]) =>
        listSettlementUnits("receivable", { ...ALL_PERIOD, partnerId: null, status, q: "", page: 1 }, db).then(
          (r) => r.rows.length,
        );
      expect({
        needsSettlement: await listed("needs_settlement"),
        undelivered: await listed("undelivered"),
        needsRedelivery: await listed("needs_redelivery"),
      }).toEqual(expected);
    });
  });
});

describe("getSettlementSummary", () => {
  test("当月・前月・未決済。未確定は金額から除いて件数に、未決済は決済済み（cash_progress paid）を含まない", async () => {
    await withRollback(async (db) => {
      await setup(db);
      const s = await getSettlementSummary("payable", TODAY, db);
      expect(summaryText(s.month)).toBe("3 件 / 外税 3,300 円（うち未確定 1 件）");
      expect(s.prevMonth).toMatchObject({ count: 1, taxExcluded: 1100 });
      expect(summaryText(s.open)).toBe("3 件 / 外税 4,400 円（うち未確定 1 件）");
    });
  });
});

describe("入金繰越額（F-052）", () => {
  test("2093-01-15 の未充当 700 を 01-20 に充当した請求は cashCarryover 700 で、一覧・サマリの額から引く。同じ日の入金の直接の充当は 0", async () => {
    await withRollback(async (db) => {
      const s = await seedInvoices(db, "2093");
      const x = await s.invoice("30");
      const y = await s.invoice("20");
      await seedCash(db, {
        side: "receivable",
        partnerId: s.customerId,
        amount: 1000,
        entryDate: "2093-01-15",
        unitId: x.unitId,
        allocated: 700,
        allocationDate: "2093-01-20",
      });
      await seedCash(db, {
        side: "receivable",
        partnerId: s.customerId,
        amount: 500,
        entryDate: "2093-01-20",
        unitId: y.unitId,
        allocated: 300,
        allocationDate: "2093-01-20",
      });
      const today = "2093-01-25" as DateOnly;
      const r = await listSettlementUnits(
        "receivable",
        { ...defaultSettlementListFilter(today), partnerId: s.customerId },
        db,
      );
      const byId = new Map(r.rows.map((row) => [row.id, row]));
      expect(byId.get(x.unitId)).toMatchObject({ targetAmount: 3000, cashCarryover: 700 });
      expect(byId.get(y.unitId)).toMatchObject({ targetAmount: 2000, cashCarryover: 0 });
      const summary = await getSettlementSummary("receivable", today, db);
      expect(summary.month.taxExcluded).toBe(5000 - 700);
      expect(summary.open.taxExcluded).toBe(5000 - 700);
      expect((await getSettlementSummary("receivable", "2093-02-10" as DateOnly, db)).prevMonth.taxExcluded).toBe(
        5000 - 700,
      );
    });
  });
});

describe("listSettlementPartners", () => {
  test("自組織を除く仕入先。登録の新しい順", async () => {
    await withRollback(async (db) => {
      const a = await seedPartner(db);
      const b = await seedPartner(db, { isSupplier: false, isCustomer: true });
      const supplierIds = (await listSettlementPartners("payable", db)).map((p) => p.id);
      expect(supplierIds).toContain(a);
      expect(supplierIds).not.toContain(b);
      expect((await listSettlementPartners("receivable", db)).map((p) => p.id)).toContain(b);
    });
  });
});
