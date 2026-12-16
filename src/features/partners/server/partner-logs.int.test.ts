// 責務: 取引先のログ（UNION ALL・並び・ページ送り・番号と行き先・金額の文）の結合テスト。WinUI PartnerActivityServiceTests の移し先。日付は 2098 年
import { and, eq, lt, sql } from "drizzle-orm";
import { describe, expect, test } from "vitest";

import { deletePurchase, savePurchase } from "@/features/purchases";
import {
  cancelCashEntry,
  ImportCarryoversInput,
  importCarryovers,
  CancelCashEntryInput,
  PostCashInput,
  postCash,
  refundPartnerBalance,
  RefundPartnerBalanceInput,
  replaceCashEntry,
  ReplaceCashEntryInput,
  saveSettlementUnit,
  voidSettlementUnit,
} from "@/features/settlements";
import type { Db } from "@/platform/db/client";
import {
  carryovers,
  cashAllocations,
  cashEntries,
  offsetGenerations,
  offsets,
  partners,
  purchaseDocuments,
  settlementUnits,
} from "@/platform/db/schema";
import { CANCEL_MARK } from "@/platform/tx/cancel-mark";
import { insertSale, lineForm, purchaseForm, seedCategory, seedPartner, USER } from "@/testing/purchase-fixtures";
import { seedPurchaseLine } from "@/testing/sales-fixtures";
import {
  seedCash,
  seedInvoices,
  seedOffset,
  seedOffsetParties,
  seedPurchase,
  seenOf,
  settlementForm,
} from "@/testing/settlement-fixtures";
import { withRollback } from "@/testing/with-rollback";

import { PARTNER_LOG_KINDS, type PartnerLogFilter, type PartnerLogKind } from "../rules/partner-activity";
import { listPartnerLogs } from "./partner-logs";
import { getPartnerSummary } from "./partner-summaries";

const ALL: PartnerLogFilter = { kinds: [...PARTNER_LOG_KINDS], from: null, to: null, page: 1 };
const logs = async (db: Db, partnerId: string, f: Partial<PartnerLogFilter> = {}) =>
  (await listPartnerLogs(partnerId, { ...ALL, ...f }, db)).rows;
const ofKind = async (db: Db, partnerId: string, kind: PartnerLogKind) => logs(db, partnerId, { kinds: [kind] });
const customer = (db: Db) => seedPartner(db, { isSupplier: false, isCustomer: true });
const docNo = () => `S-2098-${crypto.randomUUID().slice(0, 8)}`;
const unitNumber = async (db: Db, id: string) =>
  (await db.select().from(settlementUnits).where(eq(settlementUnits.id, id)))[0].unitNumber;

/** 請求／支払から入金／出金を登録し、その id を返す */
async function post(db: Db, unitId: string, amount: number, entryDate: string, side: "receivable" | "payable") {
  const [{ partnerId }] = await db.select().from(settlementUnits).where(eq(settlementUnits.id, unitId));
  const ids = async () =>
    (await db.select({ id: cashEntries.id }).from(cashEntries).where(eq(cashEntries.partnerId, partnerId))).map(
      (e) => e.id,
    );
  const before = await ids();
  await postCash(USER, PostCashInput.parse({ unitId, side, amount, entryDate }), db);
  return (await ids()).filter((id) => !before.includes(id))[0];
}
async function refund(db: Db, partnerId: string, amount: number, refundDate: string) {
  await refundPartnerBalance(
    USER,
    RefundPartnerBalanceInput.parse({ partnerId, side: "receivable", amount, refundDate }),
    db,
  );
  const [r] = await db
    .select({ id: cashEntries.id })
    .from(cashEntries)
    .where(and(eq(cashEntries.partnerId, partnerId), lt(cashEntries.amount, 0), eq(cashEntries.cancelled, false)));
  return r.id;
}

describe("PATests", () => {
  test("Same_day_logs_put_*（SQL の並び）: 同じ日の仕入 → 支払 → 出金 は 出金・支払・仕入 の順", async () => {
    await withRollback(async (db) => {
      const c = await seedCategory(db);
      const partnerId = await seedPartner(db);
      const p = await seedPurchase(db, c, { partnerId, date: "2098-08-05" });
      const unit = await saveSettlementUnit(
        USER,
        settlementForm({ side: "payable", partnerId, documentIds: [p.id], issueDate: "2098-08-05" }),
        db,
      );
      await post(db, unit.id, 100, "2098-08-05", "payable");
      expect((await logs(db, partnerId)).map((r) => r.kind)).toEqual(["disbursement", "payable", "purchase"]);
    });
  });

  test("Cancelled_cash_stays_in_logs_with_cancelled_mark: 取り消した入金は 1 行・取消済・修正できない。請求は未入金に戻る", async () => {
    await withRollback(async (db) => {
      const s = await seedInvoices(db, "2098");
      const x = await s.invoice("10");
      const entryId = await post(db, x.unitId, 1000, "2098-08-20", "receivable");
      await cancelCashEntry(
        USER,
        CancelCashEntryInput.parse({ entryId, cancelRefundIds: [], ...(await seenOf(db, entryId)) }),
        db,
      );

      const rows = await ofKind(db, s.customerId, "receipt");
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ cancelled: true, canEditCash: false, cashEntryId: entryId });
      expect(rows[0].title).toContain("取消済");
      const summary = (await getPartnerSummary(s.customerId, db))!;
      expect(summary.receivableTargetTotal).toBeGreaterThan(0);
      expect(summary.receivableOpen).toBe(summary.receivableTargetTotal);
    });
  });

  test("S17_replace_overpaid_receipt_and_cancel_matching_refund のログ: 700,000 と −200,000 は取消済、500,000 が生きている", async () => {
    await withRollback(async (db) => {
      const s = await seedInvoices(db, "2098");
      const x = await s.invoice("5000");
      const entryId = await post(db, x.unitId, 700000, "2098-08-20", "receivable");
      const refundId = await refund(db, s.customerId, 200000, "2098-08-21");
      await replaceCashEntry(
        USER,
        ReplaceCashEntryInput.parse({
          entryId,
          side: "receivable",
          amount: 500000,
          entryDate: "2098-08-20",
          cancelRefundIds: [refundId],
          ...(await seenOf(db, entryId)),
        }),
        db,
      );
      const rows = await ofKind(db, s.customerId, "receipt");
      expect(rows.map((r) => [r.amountText, r.cancelled, r.title]).sort()).toEqual(
        [
          ["-200,000 円", true, "返金（取消済）"],
          ["500,000 円", false, "入金"],
          ["700,000 円", true, "入金（取消済）"],
        ].sort(),
      );
    });
  });

  test("Partner_refund_clears_unallocated_receipt のログ: −2,000 の行の題は「返金」、番号は空で行き先なし", async () => {
    await withRollback(async (db) => {
      const customerId = await customer(db);
      await seedCash(db, { side: "receivable", partnerId: customerId, amount: 2000, entryDate: "2098-08-01" });
      const refundId = await refund(db, customerId, 2000, "2098-08-02");
      const row = (await logs(db, customerId)).find((r) => r.id === refundId)!;
      expect(row).toMatchObject({
        kind: "receipt",
        title: "返金",
        amountText: "-2,000 円",
        number: "",
        href: null,
        canEditCash: true,
        cashEntryId: refundId,
      });
    });
  });

  test("Supplier_logs_include_issue_from_sales_source_partner: 明細の仕入先のログに出庫（番号は販売・金額「—」・品目の行の頭は得意先名・数量）、得意先は販売だけ", async () => {
    await withRollback(async (db) => {
      const c = await seedCategory(db);
      const supplierId = await seedPartner(db);
      const customerId = await customer(db);
      const number = docNo();
      await insertSale(db, { documentNumber: number, salesDate: "2098-08-01", customerId }, [
        { specId: c.specId, sourcePartnerId: supplierId, quantity: "10" },
      ]);
      const issues = await ofKind(db, supplierId, "issue");
      expect(issues).toHaveLength(1);
      expect(issues[0]).toMatchObject({ number, amountText: "—", title: "出庫", deliveryDate: "—" });
      expect(issues[0].href).toBe(`/sales/${issues[0].id}`);
      expect(issues[0].detail).toHaveLength(1);
      expect(issues[0].detail[0].caption).toContain("10");

      const customerLogs = await logs(db, customerId);
      expect(customerLogs.some((r) => r.kind === "issue")).toBe(false);
      const sales = customerLogs.filter((r) => r.kind === "sales");
      expect(sales.map((r) => r.id)).toEqual([issues[0].id]);
      // 出庫の品目の行の頭は得意先名、販売の品目の行の頭は明細の仕入先名
      const item = sales[0].detail[0].title.slice((await partnerName(db, supplierId)).length + 1);
      expect(sales[0].detail[0].title).toBe(`${await partnerName(db, supplierId)} ${item}`);
      expect(issues[0].detail[0].title).toBe(`${await partnerName(db, customerId)} ${item}`);
      expect(sales[0].detail[0].caption).toMatch(/^10\D/);
    });
  });

  test("同じ販売が販売と出庫の両方（得意先が明細の仕入先でもある）: 販売が上、出庫が下（WinUI は販売を先に足す安定な並べ替え）", async () => {
    await withRollback(async (db) => {
      const c = await seedCategory(db);
      const both = await seedPartner(db, { isSupplier: true, isCustomer: true });
      await insertSale(db, { documentNumber: docNo(), salesDate: "2098-08-01", customerId: both }, [
        { specId: c.specId, sourcePartnerId: both, quantity: "10" },
      ]);
      const rows = await logs(db, both);
      expect(rows.map((r) => r.kind)).toEqual(["sales", "issue"]);
      expect(rows[0].id).toBe(rows[1].id);
    });
  });

  test("Web 版のみ: 引き当てた販売（明細の仕入先は紐づけた仕入の仕入先）も仕入先のログの出庫に出る", async () => {
    await withRollback(async (db) => {
      const s = await seedInvoices(db, "2098");
      await s.invoice("10");
      const issues = await ofKind(db, s.supplierId, "issue");
      expect(issues).toHaveLength(1);
      expect(issues[0].detail[0].title.startsWith(`${await partnerName(db, s.customerId)} `)).toBe(true);
      const sales = await ofKind(db, s.customerId, "sales");
      expect(sales[0].detail[0].title.startsWith(`${await partnerName(db, s.supplierId)} `)).toBe(true);
    });
  });

  test("Purchase_log_has_delivery_date_and_detail: 納品日・詳細・外税の金額", async () => {
    await withRollback(async (db) => {
      const c = await seedCategory(db);
      const partnerId = await seedPartner(db);
      const p = await seedPurchase(db, c, { partnerId, date: "2098-08-01" });
      await db.update(purchaseDocuments).set({ deliveryDate: "2098-08-03" }).where(eq(purchaseDocuments.id, p.id));
      const rows = await ofKind(db, partnerId, "purchase");
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        deliveryDate: "2098/08/03",
        amountText: "外税 1,000 円",
        number: p.documentNumber,
        href: `/purchases/${c.categoryId}/${p.id}`,
        cashEntryId: null,
        canEditCash: false,
      });
      expect(rows[0].detail).toHaveLength(1);
      expect(rows[0].detail[0].caption.startsWith("10")).toBe(true);
    });
  });

  test("Purchase_and_sales_logs_split_exclusive_and_inclusive_amounts: 内税だけ・外税と内税・内税の販売", async () => {
    await withRollback(async (db) => {
      const c = await seedCategory(db);
      const supplierId = await seedPartner(db);
      const customerId = await customer(db);
      const save = (date: string, lines: ReturnType<typeof lineForm>[]) =>
        savePurchase(
          USER,
          purchaseForm({ categoryId: c.categoryId, partnerId: supplierId, purchaseDate: date, lines }),
          db,
        );
      const inc = await save("2098-08-02", [
        lineForm({ specId: c.specId, quantity: "1", unitPrice: "800", unitPriceTaxMode: "inclusive" }),
      ]);
      const mixed = await save("2098-08-03", [
        lineForm({ specId: c.specId, quantity: "1", unitPrice: "500" }),
        lineForm({ specId: c.specId, quantity: "1", unitPrice: "300", unitPriceTaxMode: "inclusive" }),
      ]);
      await insertSale(db, { documentNumber: docNo(), salesDate: "2098-08-02", customerId }, [
        { specId: c.specId, sourcePartnerId: null, quantity: "1", unitPrice: "1200", unitPriceTaxMode: "inclusive" },
      ]);
      const purchases = await ofKind(db, supplierId, "purchase");
      expect(purchases.find((r) => r.id === inc.id)!.amountText).toBe("内税 800 円");
      expect(purchases.find((r) => r.id === mixed.id)!.amountText).toBe("外税 500 円／内税 300 円");
      expect(purchases.find((r) => r.id === mixed.id)!.detail).toHaveLength(2);
      expect((await ofKind(db, customerId, "sales"))[0].amountText).toBe("内税 1,200 円");
    });
  });

  test("Unconfirmed_weight_purchase_log_amount_is_pending: 清算重量が未確定の仕入は「未確定」", async () => {
    await withRollback(async (db) => {
      const c = await seedCategory(db, { pricingMode: "weight_settlement" });
      const partnerId = await seedPartner(db);
      await seedPurchaseLine(db, c, { partnerId, gross: "40", date: "2098-08-04" });
      const rows = await ofKind(db, partnerId, "purchase");
      expect(rows).toHaveLength(1);
      expect(rows[0].amountText).toBe("未確定");
      expect(rows[0].detail[0].caption).toMatch(/^総重量 40\D.*／清算重量 未確定$/);
    });
  });
});

describe("Web 版のみ", () => {
  test("listLogs は区分・期間で絞る。開始 > 終了は入れ替えず 0 件", async () => {
    await withRollback(async (db) => {
      const c = await seedCategory(db);
      const supplierId = await seedPartner(db);
      const customerId = await customer(db);
      await insertSale(db, { documentNumber: docNo(), salesDate: "2098-08-01", customerId }, [
        { specId: c.specId, sourcePartnerId: supplierId, quantity: "10" },
      ]);
      await seedPurchase(db, c, { partnerId: supplierId, date: "2098-08-05" });

      expect(await logs(db, supplierId, { kinds: ["purchase"] })).toHaveLength(1);
      expect(await logs(db, supplierId, { kinds: ["purchase"], from: "2098-08-06" })).toHaveLength(0);
      expect((await logs(db, supplierId, { to: "2098-08-04" })).map((r) => r.kind)).toEqual(["issue"]);
      expect((await logs(db, supplierId, { from: "2098-08-01", to: "2098-08-05" })).map((r) => r.kind)).toEqual([
        "purchase",
        "issue",
      ]);
      expect(await logs(db, supplierId, { from: "2098-08-05", to: "2098-08-01" })).toEqual([]);
      expect(await logs(db, supplierId, { kinds: ["offset", "carryover"] })).toEqual([]);
    });
  });

  test("番号と行き先: 入金は充当先の請求、充当を全部外された入金は取り消した充当の先、削除した請求の先は空。削除した伝票・請求は出ない", async () => {
    await withRollback(async (db) => {
      const s = await seedInvoices(db, "2098");
      const x = await s.invoice("10");
      const y = await s.invoice("20");
      const live = await post(db, x.unitId, 500, "2098-08-20", "receivable");
      const released = await seedCash(db, {
        side: "receivable",
        partnerId: s.customerId,
        amount: 300,
        entryDate: "2098-08-21",
        unitId: y.unitId,
      });
      await db.update(cashAllocations).set(CANCEL_MARK).where(eq(cashAllocations.id, released.allocationId!));
      const rows = await ofKind(db, s.customerId, "receipt");
      expect(rows.find((r) => r.id === live)).toMatchObject({
        number: await unitNumber(db, x.unitId),
        href: `/invoices/${x.unitId}`,
      });
      expect(rows.find((r) => r.id === released.entryId)).toMatchObject({
        number: await unitNumber(db, y.unitId),
        href: `/invoices/${y.unitId}`,
      });
      const invoices = await ofKind(db, s.customerId, "receivable");
      expect(invoices.find((r) => r.id === x.unitId)).toMatchObject({
        number: await unitNumber(db, x.unitId),
        href: `/invoices/${x.unitId}`,
        title: "請求",
      });

      // 請求 y を削除: 請求の行は消え、入金の番号は空
      await db.update(settlementUnits).set({ voidedAt: new Date() }).where(eq(settlementUnits.id, y.unitId));
      expect((await ofKind(db, s.customerId, "receivable")).some((r) => r.id === y.unitId)).toBe(false);
      expect((await ofKind(db, s.customerId, "receipt")).find((r) => r.id === released.entryId)).toMatchObject({
        number: "",
        href: null,
      });

      // 削除した仕入・販売は出ない
      const c = await seedCategory(db);
      const p = await seedPurchase(db, c, { partnerId: s.supplierId, date: "2098-08-01" });
      await deletePurchase(USER, { id: p.id, version: 1 }, db);
      expect((await ofKind(db, s.supplierId, "purchase")).some((r) => r.id === p.id)).toBe(false);
      await insertSale(
        db,
        { documentNumber: docNo(), salesDate: "2098-08-01", customerId: s.customerId, voided: true },
        [{ specId: c.specId, sourcePartnerId: s.supplierId, quantity: "1" }],
      );
      expect(await ofKind(db, s.customerId, "sales")).toHaveLength(2);
      expect(await ofKind(db, s.supplierId, "issue")).toHaveLength(2);
    });
  });

  test("相殺（設計 §5.7。仮決定 12）: 番号は請求側・額とメモと日付は最新の世代、取消は「相殺（取消済）」。同じ日は 入金 → 相殺 → 請求", async () => {
    await withRollback(async (db) => {
      const s = await seedOffsetParties(db);
      const R = await s.receivable("100");
      const P = await s.payable("40");
      const O = await seedOffset(db, {
        partnerId: s.partnerId,
        receivableUnitId: R,
        payableUnitId: P,
        amount: 2500,
        offsetDate: "2098-01-20",
      });
      await db
        .insert(offsetGenerations)
        .values({ offsetId: O, generation: 2, amount: 2000, offsetDate: "2098-01-31", memo: "m" });
      const cash = await seedCash(db, {
        side: "receivable",
        partnerId: s.partnerId,
        amount: 100,
        entryDate: "2098-01-31",
        unitId: R,
      });

      const rows = await logs(db, s.partnerId, { kinds: ["receipt", "offset", "receivable"] });
      expect(rows.map((r) => r.id)).toEqual([cash.entryId, O, R]);
      expect(rows[1]).toMatchObject({
        kind: "offset",
        title: "相殺",
        date: "2098-01-31",
        number: await unitNumber(db, R),
        href: `/invoices/${R}`,
        amountText: "2,000 円",
        memo: "m",
        cancelled: false,
        cashEntryId: null,
        canEditCash: false,
      });

      await db.update(offsets).set(CANCEL_MARK).where(eq(offsets.id, O));
      expect(await ofKind(db, s.partnerId, "offset")).toMatchObject([
        { id: O, title: "相殺（取消済）", cancelled: true, amountText: "2,000 円" },
      ]);
    });
  });

  test("繰越（設計 §5.7。B5）: 番号は先・額・メモなし。先を削除すると「繰越（取消済）」・番号空・行き先なし。同じ日は 入金 → 繰越 → 請求", async () => {
    await withRollback(async (db) => {
      const s = await seedOffsetParties(db);
      const A = await s.receivable("12", { issueDate: "2098-07-31" });
      const B = await s.receivable("10", { issueDate: "2098-08-31" });
      const version = (await db.select().from(settlementUnits).where(eq(settlementUnits.id, B)))[0].version;
      await importCarryovers(
        USER,
        ImportCarryoversInput.parse({ unitId: B, side: "receivable", version, fromUnitIds: [A] }),
        "2098-08-31",
        db,
      );
      const [{ id: C }] = await db.select({ id: carryovers.id }).from(carryovers).where(eq(carryovers.fromUnitId, A));
      // 請求 B を繰越より後に作った形にする（created_at の降順では B が上。繰越 → 請求 は rank で決まる）
      await db
        .update(settlementUnits)
        .set({ createdAt: sql`clock_timestamp()` })
        .where(eq(settlementUnits.id, B));
      const cash = await seedCash(db, {
        side: "receivable",
        partnerId: s.partnerId,
        amount: 100,
        entryDate: "2098-08-31",
      });

      const rows = await logs(db, s.partnerId, { kinds: ["receipt", "carryover", "receivable"] });
      expect(rows.map((r) => r.id)).toEqual([cash.entryId, C, B, A]);
      expect(rows[1]).toMatchObject({
        kind: "carryover",
        title: "繰越",
        date: "2098-08-31",
        number: await unitNumber(db, B),
        href: `/invoices/${B}`,
        amountText: "1,200 円",
        memo: "",
        cancelled: false,
        cashEntryId: null,
        canEditCash: false,
      });

      const [b] = await db.select().from(settlementUnits).where(eq(settlementUnits.id, B));
      await voidSettlementUnit(USER, { id: B, version: b.version }, db);
      expect(await ofKind(db, s.partnerId, "carryover")).toMatchObject([
        { id: C, title: "繰越（取消済）", cancelled: true, number: "", href: null, amountText: "1,200 円" },
      ]);
    });
  });

  test("ページ送り（Review Focus 4）: 同じ日・同じ作成時刻の入金 51 行は 50 行 + 1 行、重複も欠落も無く id の降順", async () => {
    await withRollback(async (db) => {
      const customerId = await customer(db);
      const ids = (
        await db
          .insert(cashEntries)
          .values(
            Array.from({ length: 51 }, () => ({
              side: "receivable" as const,
              partnerId: customerId,
              entryDate: "2098-08-01",
              amount: 100,
            })),
          )
          .returning({ id: cashEntries.id })
      ).map((e) => e.id);
      const p1 = await listPartnerLogs(customerId, { ...ALL, page: 1 }, db);
      const p2 = await listPartnerLogs(customerId, { ...ALL, page: 2 }, db);
      expect([p1.rows.length, p1.hasNext, p2.rows.length, p2.hasNext]).toEqual([50, true, 1, false]);
      expect([...p1.rows, ...p2.rows].map((r) => r.id)).toEqual([...ids].sort().reverse());
    });
  });
});

async function partnerName(db: Db, id: string) {
  const [p] = await db.select({ name: partners.name }).from(partners).where(eq(partners.id, id));
  return p.name;
}
