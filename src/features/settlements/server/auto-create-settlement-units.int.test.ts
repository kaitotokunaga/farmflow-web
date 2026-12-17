// 責務: 請求／支払の自動作成（設計 §7）を実 Postgres で確かめる。WinUI 版 SettlementAutoCreateTests の移し先。日付は他のテストと重ならない 2094-03〜04（繰越の取り込みは 2098 年）
import { and, asc, eq, inArray } from "drizzle-orm";
import { describe, expect, test } from "vitest";

import { AMOUNT_TOO_LARGE_MESSAGE } from "@/core/document-amounts";
import type { DateOnly } from "@/core/primitives";
import type { Db } from "@/platform/db/client";
import {
  carryovers,
  numberSequences,
  partners,
  purchaseDocuments,
  roundingRules,
  salesDocuments,
  salesDocumentVersions,
  settlementAdjustmentLines,
  settlementUnits,
  settlementUnitVersions,
} from "@/platform/db/schema";
import { insertSale, seedCategory, seedPartner, USER } from "@/testing/purchase-fixtures";
import { seedPurchaseLine } from "@/testing/sales-fixtures";
import { seedOffsetParties, seedPurchase, settlementForm, STANDARD } from "@/testing/settlement-fixtures";
import { withRollback } from "@/testing/with-rollback";

import { AutoCreateInput } from "../rules/auto-create";
import type { Side } from "../rules/settlement-close";
import { settlementVersionSnapshot } from "../rules/version-snapshot";
import { autoCreateSettlementUnits } from "./auto-create-settlement-units";
import { listPendingClose } from "./pending-close";
import { saveSettlementUnit } from "./save-settlement-unit";
import { setDeliveryStatus } from "./set-delivery-status";

const TODAY = "2094-04-15" as DateOnly;
const FROM = "2094-03-01";
const TO = "2094-03-31";

const input = (side: Side, selections: { partnerId: string; categoryIds: string[] }[], from = FROM, to = TO) =>
  AutoCreateInput.parse({ side, from, to, selections });
const create = (db: Db, side: Side, selections: { partnerId: string; categoryIds: string[] }[], from = FROM, to = TO) =>
  autoCreateSettlementUnits(USER, input(side, selections, from, to), TODAY, db);

const uniqName = (p: string) => `${p}-${crypto.randomUUID().slice(0, 8)}`;
async function customer(db: Db, o: Partial<typeof partners.$inferInsert> = {}) {
  const name = uniqName("得意先AC");
  const id = await seedPartner(db, { name, isCustomer: true, isSupplier: false, ...o });
  return { id, name };
}
async function supplier(db: Db) {
  const name = uniqName("仕入先AC");
  return { id: await seedPartner(db, { name }), name };
}

/** 販売 1 件（明細は既定で数量 10 × 単価 100 の外税・標準 10%）。伝票 ID を返す */
async function sale(
  db: Db,
  customerId: string,
  salesDate: string,
  lines: { specId: string; quantity?: string; unitPrice?: string }[],
) {
  const documentNumber = uniqName("AC");
  await insertSale(
    db,
    { documentNumber, salesDate, customerId },
    lines.map((l) => ({ sourcePartnerId: null, quantity: "10", taxCategoryId: STANDARD, ...l })),
  );
  const [d] = await db
    .select({ id: salesDocuments.id })
    .from(salesDocuments)
    .where(eq(salesDocuments.documentNumber, documentNumber));
  return d.id;
}

const unitsOf = (db: Db, partnerId: string) =>
  db
    .select()
    .from(settlementUnits)
    .where(eq(settlementUnits.partnerId, partnerId))
    .orderBy(asc(settlementUnits.unitNumber));
const salesUnit = async (db: Db, id: string) =>
  (
    await db.select({ unitId: salesDocuments.settlementUnitId }).from(salesDocuments).where(eq(salesDocuments.id, id))
  )[0].unitId;
const purchaseUnit = async (db: Db, id: string) =>
  (
    await db
      .select({ unitId: purchaseDocuments.settlementUnitId })
      .from(purchaseDocuments)
      .where(eq(purchaseDocuments.id, id))
  )[0].unitId;
const versionsOf = (db: Db, unitId: string) =>
  db.select().from(settlementUnitVersions).where(eq(settlementUnitVersions.unitId, unitId));
const sequence = async (db: Db, scope: "invoice" | "payment") =>
  (
    await db
      .select({ last: numberSequences.lastValue })
      .from(numberSequences)
      .where(and(eq(numberSequences.scope, scope), eq(numberSequences.period, "209404")))
  )[0]?.last ?? null;

async function rules(db: Db) {
  await db.insert(roundingRules).values([
    { target: "receivable", method: "floor", effectiveFrom: "2094-01-01" },
    { target: "payable", method: "floor", effectiveFrom: "2094-01-01" },
  ]);
}

describe("SettlementAutoCreateTests", () => {
  test("Auto_create_groups_unassigned_sales_by_customer_in_period: 期間の販売だけを 1 件に束ね、値は既定・版 1（created）、販売の version と版は変わらない", async () => {
    await withRollback(async (db) => {
      await rules(db);
      const c = await seedCategory(db);
      const C = await customer(db);
      const inPeriod = await sale(db, C.id, "2094-03-10", [{ specId: c.specId }]);
      const otherMonth = await sale(db, C.id, "2094-02-28", [{ specId: c.specId }]);

      expect(await create(db, "receivable", [{ partnerId: C.id, categoryIds: [c.categoryId] }])).toEqual({
        createdCount: 1,
        importedCount: 0,
      });

      const [u] = await unitsOf(db, C.id);
      expect(u).toMatchObject({
        side: "receivable",
        name: `${C.name} 3月分請求`,
        unitNumber: "INV-209404-001",
        issueDate: TODAY,
        transferDueDate: TODAY,
        sealChoice: "round",
        deliveryStatus: "undelivered",
        memo: null,
        internalMemo: null,
        version: 1,
      });
      expect(await salesUnit(db, inPeriod)).toBe(u.id);
      expect(await salesUnit(db, otherMonth)).toBeNull();
      expect(
        await db.select().from(settlementAdjustmentLines).where(eq(settlementAdjustmentLines.unitId, u.id)),
      ).toEqual([]);
      const v = await versionsOf(db, u.id);
      expect(v.map((x) => [x.version, x.change])).toEqual([[1, "created"]]);
      expect(settlementVersionSnapshot.parse(v[0].snapshot).documents).toHaveLength(1);
      const [s] = await db
        .select({ version: salesDocuments.version })
        .from(salesDocuments)
        .where(eq(salesDocuments.id, inPeriod));
      expect(s.version).toBe(1);
      expect(
        await db.select().from(salesDocumentVersions).where(eq(salesDocumentVersions.documentId, inPeriod)),
      ).toEqual([]);
    });
  });

  test("名称は期間が月の 1 日〜末日でなければ範囲の形", async () => {
    await withRollback(async (db) => {
      await rules(db);
      const c = await seedCategory(db);
      const C = await customer(db);
      await sale(db, C.id, "2094-03-10", [{ specId: c.specId }]);
      await create(db, "receivable", [{ partnerId: C.id, categoryIds: [c.categoryId] }], "2094-03-01", "2094-03-15");
      expect((await unitsOf(db, C.id))[0].name).toBe(`${C.name} 2094/03/01〜2094/03/15分請求`);
    });
  });

  test("Auto_create_receivable_filters_selected_partners: 選んだ得意先だけ作る", async () => {
    await withRollback(async (db) => {
      await rules(db);
      const c = await seedCategory(db);
      const A = await customer(db);
      const B = await customer(db);
      await sale(db, A.id, "2094-03-10", [{ specId: c.specId }]);
      await sale(db, B.id, "2094-03-11", [{ specId: c.specId }]);
      expect(await create(db, "receivable", [{ partnerId: B.id, categoryIds: [c.categoryId] }])).toEqual({
        createdCount: 1,
        importedCount: 0,
      });
      expect(await unitsOf(db, A.id)).toEqual([]);
      expect(await unitsOf(db, B.id)).toHaveLength(1);
    });
  });

  test("Auto_create_payable_filters_selected_partners: 選んだ仕入先だけ作る。支払は PAY- の番号・振込期日 null", async () => {
    await withRollback(async (db) => {
      await rules(db);
      const c = await seedCategory(db);
      const S = await supplier(db);
      const T = await supplier(db);
      await seedPurchase(db, c, { partnerId: S.id, date: "2094-03-10" });
      await seedPurchase(db, c, { partnerId: T.id, date: "2094-03-11" });
      expect(await create(db, "payable", [{ partnerId: T.id, categoryIds: [c.categoryId] }])).toEqual({
        createdCount: 1,
        importedCount: 0,
      });
      expect(await unitsOf(db, S.id)).toEqual([]);
      expect(await unitsOf(db, T.id)).toMatchObject([
        {
          side: "payable",
          name: `${T.name} 3月分支払`,
          unitNumber: "PAY-209404-001",
          issueDate: TODAY,
          transferDueDate: null,
          sealChoice: "round",
        },
      ]);
    });
  });

  test("List_receivable_candidates_excludes_already_billed_customers・List_payable_candidates_excludes_already_assigned_suppliers: 作った後の締め待ちにその取引先は出ない", async () => {
    await withRollback(async (db) => {
      await rules(db);
      const c = await seedCategory(db);
      const C = await customer(db);
      const S = await supplier(db);
      await sale(db, C.id, "2094-03-10", [{ specId: c.specId }]);
      await seedPurchase(db, c, { partnerId: S.id, date: "2094-03-10" });
      await create(db, "receivable", [{ partnerId: C.id, categoryIds: [c.categoryId] }]);
      await create(db, "payable", [{ partnerId: S.id, categoryIds: [c.categoryId] }]);
      const r = await listPendingClose({ side: "receivable", from: FROM as DateOnly, to: TO as DateOnly }, db);
      const p = await listPendingClose({ side: "payable", from: FROM as DateOnly, to: TO as DateOnly }, db);
      expect(r.rows.some((x) => x.partnerId === C.id)).toBe(false);
      expect(p.rows.some((x) => x.partnerId === S.id)).toBe(false);
    });
  });

  test("List_payable_candidates_excludes_harvest: 支払に入るのは仕入だけ。収穫だけなら 0 件", async () => {
    await withRollback(async (db) => {
      await rules(db);
      const c = await seedCategory(db);
      const S = await supplier(db);
      const H = await supplier(db);
      const harvestOf = async (partnerId: string) => {
        const h = await seedPurchase(db, c, { partnerId, date: "2094-03-05" });
        await db.update(purchaseDocuments).set({ kind: "harvest" }).where(eq(purchaseDocuments.id, h.id));
        return h.id;
      };
      const h1 = await harvestOf(S.id);
      const p1 = await seedPurchase(db, c, { partnerId: S.id, date: "2094-03-06" });
      await harvestOf(H.id);

      expect(
        await create(db, "payable", [
          { partnerId: S.id, categoryIds: [c.categoryId] },
          { partnerId: H.id, categoryIds: [c.categoryId] },
        ]),
      ).toEqual({ createdCount: 1, importedCount: 0 });
      const [u] = await unitsOf(db, S.id);
      expect(await purchaseUnit(db, p1.id)).toBe(u.id);
      expect(await purchaseUnit(db, h1)).toBeNull();
      expect(await unitsOf(db, H.id)).toEqual([]);
    });
  });

  test("Auto_create_payable_is_per_supplier: 仕入先ごとに 1 件、発行日はどちらも今日。番号は最古の日付の順", async () => {
    await withRollback(async (db) => {
      await rules(db);
      const c = await seedCategory(db);
      const S = await supplier(db);
      const T = await supplier(db);
      await seedPurchase(db, c, { partnerId: S.id, date: "2094-03-03" });
      await seedPurchase(db, c, { partnerId: T.id, date: "2094-03-02" });
      expect(
        await create(db, "payable", [
          { partnerId: S.id, categoryIds: [c.categoryId] },
          { partnerId: T.id, categoryIds: [c.categoryId] },
        ]),
      ).toEqual({ createdCount: 2, importedCount: 0 });
      const [s] = await unitsOf(db, S.id);
      const [t] = await unitsOf(db, T.id);
      expect([t.unitNumber, s.unitNumber]).toEqual(["PAY-209404-001", "PAY-209404-002"]);
      expect([s.issueDate, t.issueDate]).toEqual([TODAY, TODAY]);
    });
  });

  test("Auto_create_payable_filters_selected_item_categories・Auto_create_payable_selected_categories_bundle_into_one_unit", async () => {
    await withRollback(async (db) => {
      await rules(db);
      const imo = await seedCategory(db);
      const weight = await seedCategory(db);
      const S = await supplier(db);
      const potato = await seedPurchase(db, imo, { partnerId: S.id, date: "2094-03-02" });
      const w = await seedPurchase(db, weight, { partnerId: S.id, date: "2094-03-03" });

      expect(await create(db, "payable", [{ partnerId: S.id, categoryIds: [imo.categoryId] }])).toEqual({
        createdCount: 1,
        importedCount: 0,
      });
      const [u] = await unitsOf(db, S.id);
      expect(await purchaseUnit(db, potato.id)).toBe(u.id);
      expect(await purchaseUnit(db, w.id)).toBeNull();
    });
    await withRollback(async (db) => {
      await rules(db);
      const imo = await seedCategory(db);
      const weight = await seedCategory(db);
      const S = await supplier(db);
      const potato = await seedPurchase(db, imo, { partnerId: S.id, date: "2094-03-02" });
      const w = await seedPurchase(db, weight, { partnerId: S.id, date: "2094-03-03" });

      expect(
        await create(db, "payable", [{ partnerId: S.id, categoryIds: [imo.categoryId, weight.categoryId] }]),
      ).toEqual({ createdCount: 1, importedCount: 0 });
      const [u] = await unitsOf(db, S.id);
      expect([await purchaseUnit(db, potato.id), await purchaseUnit(db, w.id)]).toEqual([u.id, u.id]);
    });
  });

  // WinUI は請求で区分を見ない（Auto_create_receivable_ignores_item_category_filter）が、Web は請求も区分で選ぶ（設計 P2 §5.3・§7）
  test("Auto_create_receivable_ignores_item_category_filter（意味を変えた 1）: 得意先のすべての区分を選ぶと 1 件に全部入る", async () => {
    await withRollback(async (db) => {
      await rules(db);
      const imo = await seedCategory(db);
      const weight = await seedCategory(db);
      const C = await customer(db);
      const s1 = await sale(db, C.id, "2094-03-10", [{ specId: imo.specId }]);
      const s2 = await sale(db, C.id, "2094-03-11", [{ specId: weight.specId }, { specId: imo.specId }]);
      expect(
        await create(db, "receivable", [{ partnerId: C.id, categoryIds: [imo.categoryId, weight.categoryId] }]),
      ).toEqual({ createdCount: 1, importedCount: 0 });
      const [u] = await unitsOf(db, C.id);
      expect([await salesUnit(db, s1), await salesUnit(db, s2)]).toEqual([u.id, u.id]);
    });
  });

  test("Auto_create_receivable_ignores_item_category_filter（意味を変えた 2）: 選んだ区分の明細が無い販売は入らない", async () => {
    await withRollback(async (db) => {
      await rules(db);
      const imo = await seedCategory(db);
      const weight = await seedCategory(db);
      const C = await customer(db);
      const s1 = await sale(db, C.id, "2094-03-10", [{ specId: imo.specId }]);
      const s2 = await sale(db, C.id, "2094-03-11", [{ specId: weight.specId }]);
      expect(await create(db, "receivable", [{ partnerId: C.id, categoryIds: [imo.categoryId] }])).toEqual({
        createdCount: 1,
        importedCount: 0,
      });
      const [u] = await unitsOf(db, C.id);
      expect([await salesUnit(db, s1), await salesUnit(db, s2)]).toEqual([u.id, null]);
    });
  });

  test("Auto_create_receivable_after_sales_save: 締めた金額は手で作った請求と同じ（外税 1,000 と 2,000、標準 10%）", async () => {
    const amountsOf = (u: typeof settlementUnits.$inferSelect) => ({
      documentsTotal: u.documentsTotal,
      adjustmentsTotal: u.adjustmentsTotal,
      taxTotal: u.taxTotal,
      clearingAmount: u.clearingAmount,
      offsetAmount: u.offsetAmount,
      carryoverAmount: u.carryoverAmount,
      targetAmount: u.targetAmount,
    });
    const seedSales = async (db: Db) => {
      await rules(db);
      const c = await seedCategory(db);
      const C = await customer(db);
      const ids = [
        await sale(db, C.id, "2094-03-10", [{ specId: c.specId, quantity: "10" }]),
        await sale(db, C.id, "2094-03-11", [{ specId: c.specId, quantity: "20" }]),
      ];
      return { c, C, ids };
    };
    let auto!: ReturnType<typeof amountsOf>;
    await withRollback(async (db) => {
      const { c, C } = await seedSales(db);
      await create(db, "receivable", [{ partnerId: C.id, categoryIds: [c.categoryId] }]);
      const [u] = await unitsOf(db, C.id);
      auto = amountsOf(u);
      expect(auto).toMatchObject({ documentsTotal: 3000, taxTotal: 300, clearingAmount: 3300 });
    });
    await withRollback(async (db) => {
      const { C, ids } = await seedSales(db);
      const r = await saveSettlementUnit(
        USER,
        settlementForm({ side: "receivable", partnerId: C.id, issueDate: TODAY, documentIds: ids }),
        db,
      );
      const [u] = await db.select().from(settlementUnits).where(eq(settlementUnits.id, r.id));
      expect(amountsOf(u)).toEqual(auto);
    });
  });

  test("入らない: ヘッダの仕入先が空・明細の仕入先だけが合う・取り消し・期間外。入る: 未出荷の販売・清算重量が未確定の仕入（版の amountUnconfirmed が true）", async () => {
    await withRollback(async (db) => {
      await rules(db);
      const c = await seedCategory(db);
      const w = await seedCategory(db, { pricingMode: "weight_settlement" });
      const S = await supplier(db);
      const T = await supplier(db);
      const headless = await seedPurchase(db, c, { partnerId: S.id, date: "2094-03-10" });
      await db.update(purchaseDocuments).set({ partnerId: null }).where(eq(purchaseDocuments.id, headless.id));
      const lineOnly = await seedPurchase(db, c, { partnerId: S.id, date: "2094-03-11" });
      await db.update(purchaseDocuments).set({ partnerId: T.id }).where(eq(purchaseDocuments.id, lineOnly.id));
      const voided = await seedPurchase(db, c, { partnerId: S.id, date: "2094-03-12" });
      await db.update(purchaseDocuments).set({ voidedAt: new Date() }).where(eq(purchaseDocuments.id, voided.id));
      const outside = await seedPurchase(db, c, { partnerId: S.id, date: "2094-04-01" });
      const unconfirmed = await seedPurchaseLine(db, w, { partnerId: S.id, gross: "100", date: "2094-03-13" });

      expect(await create(db, "payable", [{ partnerId: S.id, categoryIds: [c.categoryId, w.categoryId] }])).toEqual({
        createdCount: 1,
        importedCount: 0,
      });
      const [u] = await unitsOf(db, S.id);
      expect(await purchaseUnit(db, unconfirmed.purchaseDocumentId)).toBe(u.id);
      for (const id of [headless.id, lineOnly.id, voided.id, outside.id]) expect(await purchaseUnit(db, id)).toBeNull();
      const [v] = await versionsOf(db, u.id);
      expect(settlementVersionSnapshot.parse(v.snapshot).amounts.amountUnconfirmed).toBe(true);

      // 未出荷の販売（出荷日・在庫の引当が無い販売）も入る
      const C = await customer(db);
      const unshipped = await sale(db, C.id, "2094-03-20", [{ specId: c.specId }]);
      await create(db, "receivable", [{ partnerId: C.id, categoryIds: [c.categoryId] }]);
      expect(await salesUnit(db, unshipped)).toBe((await unitsOf(db, C.id))[0].id);
    });
  });

  test("反対の side: 支払で得意先の ID を選んでも 0 件", async () => {
    await withRollback(async (db) => {
      await rules(db);
      const c = await seedCategory(db);
      const C = await customer(db);
      await sale(db, C.id, "2094-03-10", [{ specId: c.specId }]);
      expect(await create(db, "payable", [{ partnerId: C.id, categoryIds: [c.categoryId] }])).toEqual({
        createdCount: 0,
        importedCount: 0,
      });
      expect(await unitsOf(db, C.id)).toEqual([]);
    });
  });

  test("伝票が全部手の請求に入っていれば 0 件で、番号は進まない", async () => {
    await withRollback(async (db) => {
      await rules(db);
      const c = await seedCategory(db);
      const C = await customer(db);
      const s = await sale(db, C.id, "2094-03-10", [{ specId: c.specId }]);
      await saveSettlementUnit(
        USER,
        settlementForm({ side: "receivable", partnerId: C.id, issueDate: TODAY, documentIds: [s] }),
        db,
      );
      expect(await create(db, "receivable", [{ partnerId: C.id, categoryIds: [c.categoryId] }])).toEqual({
        createdCount: 0,
        importedCount: 0,
      });
      expect(await sequence(db, "invoice")).toBe(1);
      expect(await unitsOf(db, C.id)).toHaveLength(1);
    });
  });

  test("途中で失敗（設計 §8.3）: 2 件目の締めで円の桁があふれると何も作らず、番号も使わない", async () => {
    await withRollback(async (db) => {
      await rules(db);
      const c = await seedCategory(db);
      const A = await customer(db);
      const B = await customer(db);
      const a = await sale(db, A.id, "2094-03-01", [{ specId: c.specId }]);
      for (const day of ["02", "03"])
        await sale(db, B.id, `2094-03-${day}`, [{ specId: c.specId, quantity: "1", unitPrice: "1500000000" }]);
      await expect(
        create(db, "receivable", [
          { partnerId: A.id, categoryIds: [c.categoryId] },
          { partnerId: B.id, categoryIds: [c.categoryId] },
        ]),
      ).rejects.toMatchObject({ code: "invalid_input", message: AMOUNT_TOO_LARGE_MESSAGE });
      expect(
        await db
          .select()
          .from(settlementUnits)
          .where(inArray(settlementUnits.partnerId, [A.id, B.id])),
      ).toEqual([]);
      expect(await salesUnit(db, a)).toBeNull();
      expect(await sequence(db, "invoice")).toBeNull();
    });
  });

  test("締め待ちを読んだ後に取引先の名前を変えると、名称は新しい名前", async () => {
    await withRollback(async (db) => {
      await rules(db);
      const c = await seedCategory(db);
      const C = await customer(db);
      await sale(db, C.id, "2094-03-10", [{ specId: c.specId }]);
      await listPendingClose({ side: "receivable", from: FROM as DateOnly, to: TO as DateOnly }, db);
      const renamed = uniqName("改名");
      await db.update(partners).set({ name: renamed }).where(eq(partners.id, C.id));
      await create(db, "receivable", [{ partnerId: C.id, categoryIds: [c.categoryId] }]);
      expect((await unitsOf(db, C.id))[0].name).toBe(`${renamed} 3月分請求`);
    });
  });

  test("Auto_create_twice_does_not_duplicate_units: 同じ入力の 2 回目は 0 件", async () => {
    await withRollback(async (db) => {
      await rules(db);
      const c = await seedCategory(db);
      const C = await customer(db);
      await sale(db, C.id, "2094-03-10", [{ specId: c.specId }]);
      const sel = [{ partnerId: C.id, categoryIds: [c.categoryId] }];
      expect(await create(db, "receivable", sel)).toEqual({ createdCount: 1, importedCount: 0 });
      expect(await create(db, "receivable", sel)).toEqual({ createdCount: 0, importedCount: 0 });
      expect(await unitsOf(db, C.id)).toHaveLength(1);
    });
  });

  test("締め待ちを読んだ後に足した販売も入る", async () => {
    await withRollback(async (db) => {
      await rules(db);
      const c = await seedCategory(db);
      const C = await customer(db);
      const s1 = await sale(db, C.id, "2094-03-10", [{ specId: c.specId }]);
      await listPendingClose({ side: "receivable", from: FROM as DateOnly, to: TO as DateOnly }, db);
      const s2 = await sale(db, C.id, "2094-03-20", [{ specId: c.specId }]);
      await create(db, "receivable", [{ partnerId: C.id, categoryIds: [c.categoryId] }]);
      const [u] = await unitsOf(db, C.id);
      expect([await salesUnit(db, s1), await salesUnit(db, s2)]).toEqual([u.id, u.id]);
      expect(settlementVersionSnapshot.parse((await versionsOf(db, u.id))[0].snapshot).documents).toHaveLength(2);
    });
  });
});

describe("繰越の取り込み（Scn S9。設計 §4.6・§5.5、仮決定 32）。日付は 2098 年", () => {
  const S9_TODAY = "2098-08-31" as DateOnly;
  const runS9 = (
    db: Db,
    selections: { partnerId: string; categoryIds: string[] }[],
    o: { today?: DateOnly; importCarryovers?: boolean; side?: Side } = {},
  ) =>
    autoCreateSettlementUnits(
      USER,
      AutoCreateInput.parse({
        side: o.side ?? "receivable",
        from: "2098-08-01",
        to: "2098-08-31",
        selections,
        importCarryovers: o.importCarryovers,
      }),
      o.today ?? S9_TODAY,
      db,
    );
  /** 未入金の請求 A（3,500・交付済）と、08 月の未算入の販売 1 件 */
  async function setupS9(db: Db, issueDate = "2098-07-31" as DateOnly) {
    const s = await seedOffsetParties(db);
    const A = await s.receivable("35", { issueDate });
    const [a] = await db.select().from(settlementUnits).where(eq(settlementUnits.id, A));
    await setDeliveryStatus(USER, { id: A, version: a.version, to: "delivered" }, db);
    const [c] = s.categories;
    await sale(db, s.partnerId, "2098-08-10", [{ specId: c.specId }]);
    return {
      parties: s,
      partnerId: s.partnerId,
      A,
      selection: { partnerId: s.partnerId, categoryIds: [c.categoryId] },
    };
  }
  const carryoversOf = (db: Db, partnerId: string) =>
    db
      .select({
        fromUnitId: carryovers.fromUnitId,
        toUnitId: carryovers.toUnitId,
        amount: carryovers.amount,
        carryoverDate: carryovers.carryoverDate,
      })
      .from(carryovers)
      .where(and(eq(carryovers.partnerId, partnerId), eq(carryovers.cancelled, false)));
  const createdUnit = async (db: Db, partnerId: string, A: string) =>
    (await unitsOf(db, partnerId)).find((u) => u.id !== A)!;

  test("Scn S9: 作った請求に A の繰越 1 本（対象額に入る・版は created の 1 つ）、A は差額 0・交付据え置き・reclosed", async () => {
    await withRollback(async (db) => {
      const s = await setupS9(db);

      expect(await runS9(db, [s.selection])).toEqual({ createdCount: 1, importedCount: 1 });

      const u = await createdUnit(db, s.partnerId, s.A);
      expect(await carryoversOf(db, s.partnerId)).toEqual([
        { fromUnitId: s.A, toUnitId: u.id, amount: 3500, carryoverDate: S9_TODAY },
      ]);
      expect(u).toMatchObject({ issueDate: S9_TODAY, carryoverAmount: 3500, version: 1 });
      expect(u.targetAmount).toBe(u.clearingAmount + 3500);
      const v = await versionsOf(db, u.id);
      expect(v.map((x) => [x.version, x.change])).toEqual([[1, "created"]]);
      expect(settlementVersionSnapshot.parse(v[0].snapshot).amounts.carryoverAmount).toBe(3500);

      const [a] = await db.select().from(settlementUnits).where(eq(settlementUnits.id, s.A));
      expect(a).toMatchObject({ carryoverAmount: -3500, difference: 0, deliveryStatus: "delivered" });
      const av = await versionsOf(db, s.A);
      expect(av.sort((x, y) => x.version - y.version).at(-1)!.change).toBe("reclosed");
    });
  });

  test("importCarryovers: false なら取り込まない", async () => {
    await withRollback(async (db) => {
      const s = await setupS9(db);
      expect(await runS9(db, [s.selection], { importCarryovers: false })).toEqual({
        createdCount: 1,
        importedCount: 0,
      });
      expect(await carryoversOf(db, s.partnerId)).toEqual([]);
    });
  });

  test("A の発行日が今日なら取り込まない（発行日 < 今日）", async () => {
    await withRollback(async (db) => {
      const s = await setupS9(db, S9_TODAY);
      expect(await runS9(db, [s.selection])).toEqual({ createdCount: 1, importedCount: 0 });
      expect(await carryoversOf(db, s.partnerId)).toEqual([]);
    });
  });

  test("取引先 2 つにそれぞれ元があれば、それぞれの請求に取り込む", async () => {
    await withRollback(async (db) => {
      const s1 = await setupS9(db);
      const s2 = await setupS9(db);
      expect(await runS9(db, [s1.selection, s2.selection])).toEqual({ createdCount: 2, importedCount: 2 });
      for (const s of [s1, s2]) {
        const u = await createdUnit(db, s.partnerId, s.A);
        expect(await carryoversOf(db, s.partnerId)).toEqual([
          { fromUnitId: s.A, toUnitId: u.id, amount: 3500, carryoverDate: S9_TODAY },
        ]);
      }
    });
  });

  test("1 つの取引先に元 2 件なら、両方を取り込む（importedCount 2・繰越 2 本）", async () => {
    await withRollback(async (db) => {
      const s = await setupS9(db);
      const A2 = await s.parties.receivable("20", { issueDate: "2098-07-15" as DateOnly });

      expect(await runS9(db, [s.selection])).toEqual({ createdCount: 1, importedCount: 2 });

      const u = (await unitsOf(db, s.partnerId)).find((x) => x.id !== s.A && x.id !== A2)!;
      const rows = await carryoversOf(db, s.partnerId);
      expect(rows.map((r) => [r.fromUnitId, r.toUnitId, r.amount]).sort()).toEqual(
        [
          [s.A, u.id, 3500],
          [A2, u.id, 2000],
        ].sort(),
      );
    });
  });

  test("清算重量未確定の支払の元は取り込まず、数えない（importedCount 0）", async () => {
    await withRollback(async (db) => {
      const p = await seedOffsetParties(db);
      const [c, w] = p.categories;
      // 元 A = 確定の仕入（差額 > 0 で列の候補に入る）+ 清算重量未確定の仕入。ロックの後の判定で未確定として飛ばされる
      const confirmed = await seedPurchase(db, c, { partnerId: p.partnerId, date: "2098-07-10" });
      const unconfirmed = await seedPurchaseLine(db, w, { partnerId: p.partnerId, gross: "40", date: "2098-07-11" });
      const { id: A } = await saveSettlementUnit(
        USER,
        settlementForm({
          side: "payable",
          partnerId: p.partnerId,
          issueDate: "2098-07-31",
          documentIds: [confirmed.id, unconfirmed.purchaseDocumentId],
        }),
        db,
      );
      const [a] = await db.select().from(settlementUnits).where(eq(settlementUnits.id, A));
      expect(a.difference).toBeGreaterThan(0);
      await seedPurchase(db, c, { partnerId: p.partnerId, date: "2098-08-10" });

      const selection = { partnerId: p.partnerId, categoryIds: [c.categoryId, w.categoryId] };
      const result = await runS9(db, [selection], { side: "payable" });
      expect(result).toEqual({ createdCount: 1, importedCount: 0 });
      expect(await carryoversOf(db, p.partnerId)).toEqual([]);
    });
  });

  test("Scn S9: 取り込んだ元は、もう候補に出ない（もう一度自動作成して importedCount 0）", async () => {
    await withRollback(async (db) => {
      const s = await setupS9(db);
      expect(await runS9(db, [s.selection])).toEqual({ createdCount: 1, importedCount: 1 });
      await sale(db, s.partnerId, "2098-08-20", [{ specId: s.parties.categories[0].specId }]);

      // 2 回目も同じ今日（S9_TODAY）で流す。1 回目に作った請求は発行日 = 今日なので元にならず、A は差額 0 で候補でない
      expect(await runS9(db, [s.selection])).toEqual({ createdCount: 1, importedCount: 0 });
      expect(await carryoversOf(db, s.partnerId)).toHaveLength(1);
    });
  });
});
