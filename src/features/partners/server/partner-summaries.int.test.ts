// 責務: 取引先の集計（一覧・全体・1 件）の結合テスト。WinUI PartnerActivityServiceTests（PATests）と BalTests の 1 件の移し先。日付は 2098 年
import { eq } from "drizzle-orm";
import { describe, expect, test } from "vitest";

import { savePurchase } from "@/features/purchases";
import { PostCashInput, postCash, saveSettlementUnit } from "@/features/settlements";
import type { Db } from "@/platform/db/client";
import { partners, settlementUnits } from "@/platform/db/schema";
import { insertSale, lineForm, purchaseForm, seedCategory, seedPartner, USER } from "@/testing/purchase-fixtures";
import { seedPurchaseLine } from "@/testing/sales-fixtures";
import { seedCash, seedInvoices, seedPurchase, settlementForm } from "@/testing/settlement-fixtures";
import { withRollback } from "@/testing/with-rollback";

import { PARTNER_LOG_KINDS, type PartnerListFilter } from "../rules/partner-activity";
import { listPartnerLogs } from "./partner-logs";
import { getPartnerSummary, listPartnerOptions, listPartnerSummaries, sumPartnerSummaries } from "./partner-summaries";

const ALL: PartnerListFilter = { partnerId: null, purchase: "all", sales: "all", q: "" };
const customer = (db: Db, name?: string) =>
  seedPartner(db, { isSupplier: false, isCustomer: true, ...(name ? { name } : {}) });
const docNo = () => `S-2098-${crypto.randomUUID().slice(0, 8)}`;
/** 得意先の販売 1 件（明細 1 つ。金額 = 数量 × 単価） */
const sale = (
  db: Db,
  specId: string,
  customerId: string,
  o: { quantity?: string; unitPrice?: string; unitPriceTaxMode?: "exclusive" | "inclusive" } = {},
) =>
  insertSale(db, { documentNumber: docNo(), salesDate: "2098-08-01", customerId }, [
    { specId, sourcePartnerId: null, quantity: o.quantity ?? "10", ...o },
  ]);

describe("PATests", () => {
  test("Billed_remaining_is_open_and_unconfirmed_is_zero: 請求に入れた販売は未入金で、未算入は 0", async () => {
    await withRollback(async (db) => {
      const s = await seedInvoices(db, "2098");
      await s.invoice("10");
      const summary = (await getPartnerSummary(s.customerId, db))!;
      expect(summary.receivableTargetTotal).toBeGreaterThan(0);
      expect(summary.receivableOpen).toBe(summary.receivableTargetTotal);
      // fixture の販売は内税
      expect(summary.unassignedReceivableTaxExcluded).toBe(0);
      expect(summary.unassignedReceivableTaxIncluded).toBe(0);
    });
  });

  test("Payable_target_total_is_issued_amount_not_unassigned_or_open: 支払総額は支払の対象額、未出金は対象額 − 出金、未算入は支払に入れていない仕入", async () => {
    await withRollback(async (db) => {
      const c = await seedCategory(db);
      const partnerId = await seedPartner(db);
      const billed = await seedPurchase(db, c, { partnerId, quantity: "10", unitPrice: "100", date: "2098-08-01" });
      await seedPurchase(db, c, { partnerId, quantity: "5", unitPrice: "100", date: "2098-08-02" });
      const unit = await saveSettlementUnit(
        USER,
        settlementForm({ side: "payable", partnerId, documentIds: [billed.id], issueDate: "2098-08-20" }),
        db,
      );
      await postCash(
        USER,
        PostCashInput.parse({ unitId: unit.id, side: "payable", amount: 400, entryDate: "2098-08-21" }),
        db,
      );
      const [after] = await db.select().from(settlementUnits).where(eq(settlementUnits.id, unit.id));
      const summary = (await getPartnerSummary(partnerId, db))!;
      expect(summary.payableTargetTotal).toBe(after.targetAmount);
      expect(summary.payableOpen).toBe(after.targetAmount - 400);
      expect(summary.unassignedPayableTaxExcluded).toBe(500);
      expect(summary.unassignedPayableTaxIncluded).toBe(0);
      expect(summary.payableOpen).toBeLessThan(summary.payableTargetTotal);
    });
  });

  test("Unassigned_totals_keep_inclusive_separate: 内税の仕入 800・販売 1200 は内税の列", async () => {
    await withRollback(async (db) => {
      const c = await seedCategory(db);
      const supplierId = await seedPartner(db);
      const customerId = await customer(db);
      await savePurchase(
        USER,
        purchaseForm({
          categoryId: c.categoryId,
          partnerId: supplierId,
          purchaseDate: "2098-08-02",
          lines: [lineForm({ specId: c.specId, quantity: "1", unitPrice: "800", unitPriceTaxMode: "inclusive" })],
        }),
        db,
      );
      await sale(db, c.specId, customerId, { quantity: "1", unitPrice: "1200", unitPriceTaxMode: "inclusive" });
      const pay = (await getPartnerSummary(supplierId, db))!;
      const rec = (await getPartnerSummary(customerId, db))!;
      expect([pay.unassignedPayableTaxExcluded, pay.unassignedPayableTaxIncluded]).toEqual([0, 800]);
      expect([rec.unassignedReceivableTaxExcluded, rec.unassignedReceivableTaxIncluded]).toEqual([0, 1200]);
    });
  });

  test("Web 版のみ: 清算重量未確定の仕入の支払は支払総額に入らない", async () => {
    await withRollback(async (db) => {
      const c = await seedCategory(db, { pricingMode: "weight_settlement" });
      const partnerId = await seedPartner(db);
      const p = await seedPurchaseLine(db, c, { partnerId, gross: "40", date: "2098-08-01" });
      await saveSettlementUnit(
        USER,
        settlementForm({
          side: "payable",
          partnerId,
          documentIds: [p.purchaseDocumentId],
          issueDate: "2098-08-01",
        }),
        db,
      );
      expect((await getPartnerSummary(partnerId, db))!.payableTargetTotal).toBe(0);
    });
  });

  test("ListSummaries_matches_query_scan_on_in_memory の読み替え: 一覧の行と 1 件の読み取りが全部の列で同じ。停止中は一覧に出ず 1 件は出る。自社は null", async () => {
    await withRollback(async (db) => {
      const c = await seedCategory(db);
      const customerId = await customer(db);
      await sale(db, c.specId, customerId);
      await seedCash(db, { side: "receivable", partnerId: customerId, amount: 300, entryDate: "2098-08-02" });

      const one = await getPartnerSummary(customerId, db);
      const listed = (await listPartnerSummaries({ ...ALL, partnerId: customerId }, db))[0];
      expect(listed).toEqual(one);
      expect(one).toMatchObject({ salesCount: 1, unassignedReceivableTaxExcluded: 1000, depositBalance: 300 });

      await db.update(partners).set({ isSuspended: true }).where(eq(partners.id, customerId));
      expect(await listPartnerSummaries({ ...ALL, partnerId: customerId }, db)).toEqual([]);
      expect(await getPartnerSummary(customerId, db)).toEqual(one);
      expect((await listPartnerOptions(db)).some((p) => p.id === customerId)).toBe(false);

      let [self] = await db.select({ id: partners.id }).from(partners).where(eq(partners.isSystemCompany, true));
      if (!self)
        [self] = await db
          .insert(partners)
          .values({ name: "自社T", isSystemCompany: true })
          .returning({ id: partners.id });
      expect(await getPartnerSummary(self.id, db)).toBeNull();
      expect(await getPartnerSummary(crypto.randomUUID(), db)).toBeNull();
    });
  });

  test("絞り込み: 要対応・キーワード（部分一致・大文字小文字を問わない）・取引先。一覧の並びは名前順（WinUI 本番 PartnerActivitySummaryReader）、候補は作成時刻の降順 → 名前。sum は絞り込みに関係なく全体の行の和", async () => {
    await withRollback(async (db) => {
      const c = await seedCategory(db);
      const tag = crypto.randomUUID().slice(0, 8);
      const needs = await seedPartner(db, { name: `B-Abc${tag}` });
      const quiet = await seedPartner(db, { name: `A-Abc${tag}` });
      const leftover = await seedPartner(db, { name: `C-xyz${tag}` });
      await seedPurchase(db, c, { partnerId: needs, date: "2098-08-01" });
      await seedCash(db, { side: "payable", partnerId: leftover, amount: 100, entryDate: "2098-08-01" });
      const ids = (rows: { partnerId: string }[]) =>
        rows.map((r) => r.partnerId).filter((id) => [needs, quiet, leftover].includes(id));

      // 作成時刻は B が新しく、C が古い。一覧は作成時刻に関係なく名前順、候補は作成時刻の降順
      await db
        .update(partners)
        .set({ createdAt: new Date("2098-01-03") })
        .where(eq(partners.id, needs));
      await db
        .update(partners)
        .set({ createdAt: new Date("2098-01-01") })
        .where(eq(partners.id, leftover));
      await db
        .update(partners)
        .set({ createdAt: new Date("2098-01-02") })
        .where(eq(partners.id, quiet));
      expect(ids(await listPartnerSummaries(ALL, db))).toEqual([quiet, needs, leftover]);
      expect(ids(await listPartnerSummaries({ ...ALL, purchase: "needs" }, db))).toEqual([needs, leftover]);
      expect(ids(await listPartnerSummaries({ ...ALL, sales: "needs" }, db))).toEqual([]);
      expect(ids(await listPartnerSummaries({ ...ALL, q: `abc${tag.toUpperCase()}` }, db))).toEqual([quiet, needs]);
      expect(ids(await listPartnerSummaries({ ...ALL, q: "%" }, db))).toEqual([]);
      expect(ids(await listPartnerSummaries({ ...ALL, partnerId: leftover }, db))).toEqual([leftover]);
      expect(ids(await listPartnerOptions(db).then((o) => o.map((p) => ({ partnerId: p.id }))))).toEqual([
        needs,
        quiet,
        leftover,
      ]);

      const rows = await listPartnerSummaries(ALL, db);
      const sum = await sumPartnerSummaries(db);
      for (const key of Object.keys(sum) as (keyof typeof sum)[])
        expect(sum[key]).toBe(rows.reduce((a, r) => a + r[key], 0));
      expect(sum.purchaseCount).toBeGreaterThanOrEqual(1);
    });
  });
});

describe("BalTests", () => {
  test("Partner_activity_summary_keeps_unconfirmed_out_of_open: 未充当の入金 3000 と未算入の販売 1000 は未入金に入らない", async () => {
    await withRollback(async (db) => {
      const c = await seedCategory(db);
      const customerId = await customer(db);
      await seedCash(db, { side: "receivable", partnerId: customerId, amount: 3000, entryDate: "2098-08-01" });
      await sale(db, c.specId, customerId);
      expect(await getPartnerSummary(customerId, db)).toMatchObject({
        receivableOpen: 0,
        unassignedReceivableTaxExcluded: 1000,
        depositBalance: 3000,
        salesCount: 1,
        receivableTargetTotal: 0,
        purchaseCount: 0,
      });
      const logs = (kinds: (typeof PARTNER_LOG_KINDS)[number][]) =>
        listPartnerLogs(customerId, { kinds, from: null, to: null, page: 1 }, db).then((r) =>
          r.rows.map((x) => x.kind),
        );
      expect(await logs([...PARTNER_LOG_KINDS])).toEqual(["receipt", "sales"]);
      expect(await logs(["sales"])).toEqual(["sales"]);
      expect(await logs(["purchase"])).toEqual([]);
    });
  });
});

describe("SettlementQueryTests", () => {
  test("QueryCashEntriesForPartner_filters_kind: 入金は未充当入金、出金は未充当出金。別の取引先は 0", async () => {
    await withRollback(async (db) => {
      const customerId = await customer(db);
      const other = await customer(db);
      await seedCash(db, { side: "receivable", partnerId: customerId, amount: 1000, entryDate: "2098-08-01" });
      await seedCash(db, { side: "payable", partnerId: customerId, amount: 200, entryDate: "2098-08-01" });
      expect(await getPartnerSummary(customerId, db)).toMatchObject({ depositBalance: 1000, prepaidBalance: 200 });
      expect(await getPartnerSummary(other, db)).toMatchObject({ depositBalance: 0, prepaidBalance: 0 });
    });
  });
});
