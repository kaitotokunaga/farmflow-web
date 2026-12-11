// 責務: 販売一覧の読み出し（絞り込み・ページ送り・合計）を実 Postgres で確かめる（ロールバックで後片付け）
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import type { Db } from "@/platform/db/client";
import {
  salesDocuments,
  salesLineAllocations,
  salesLineAuxiliaries,
  salesLines,
  settlementUnits,
  surchargeTypes,
} from "@/platform/db/schema";
import { seedAuxiliaryType, seedPartner } from "@/testing/purchase-fixtures";
import { seedPurchaseLine, setupSales } from "@/testing/sales-fixtures";
import { withRollback } from "@/testing/with-rollback";

import { defaultSalesListFilter, type SalesListFilter } from "../rules/sales-list";
import { listSalesCustomers, listSalesDocuments, listSalesLines } from "./sales-list";

const filter = (o: Partial<SalesListFilter> = {}): SalesListFilter => ({
  ...defaultSalesListFilter("2091-06-15"),
  ...o,
});

type LineIn = { unitPrice?: string; amount?: number; mode?: "exclusive" | "inclusive"; memo?: string; qty?: string };

/** 直接足す販売（画面を通さずに値を決める） */
async function insertDoc(
  db: Db,
  s: { specId: string; customerId: string },
  d: Partial<typeof salesDocuments.$inferInsert> & { documentNumber: string; salesDate: string },
  lines: LineIn[] = [{}],
) {
  const [doc] = await db
    .insert(salesDocuments)
    .values({ customerId: s.customerId, roundingMethod: "floor", ...d })
    .returning({ id: salesDocuments.id });
  const ls = await db
    .insert(salesLines)
    .values(
      lines.map((l, i) => ({
        documentId: doc.id,
        lineNo: i + 1,
        specId: s.specId,
        quantity: l.qty ?? "10",
        unitPrice: l.unitPrice ?? "100",
        unitPriceTaxMode: l.mode ?? "exclusive",
        taxCategoryId: "12121212-1212-1212-1212-121212121202",
        lineAmount: l.amount ?? 1000,
        memo: l.memo,
      })),
    )
    .returning({ id: salesLines.id });
  return { id: doc.id, lineIds: ls.map((l) => l.id) };
}

describe("listSalesDocuments / listSalesLines", () => {
  it("期間・得意先・出荷・算入・単価未入力で絞る。取り消しと期間外は出ない", () =>
    withRollback(async (db) => {
      const s = await setupSales(db);
      const other = await seedPartner(db, { isSupplier: false, isCustomer: true });
      const base = { documentNumber: "S-T-1", salesDate: "2091-06-10" };
      const a = await insertDoc(db, s, base, [{}, { unitPrice: "0", amount: 0 }]);
      const shipped = await insertDoc(db, s, {
        documentNumber: "S-T-2",
        salesDate: "2091-06-11",
        shippingStatus: "shipped",
      });
      const cust = await insertDoc(
        db,
        { ...s, customerId: other },
        { documentNumber: "S-T-3", salesDate: "2091-06-12" },
      );
      const [u] = await db
        .insert(settlementUnits)
        .values({
          side: "receivable",
          unitNumber: "I-T-9",
          partnerId: s.customerId,
          name: "請求",
          issueDate: "2091-06-30",
          transferDueDate: "2091-07-31",
        })
        .returning({ id: settlementUnits.id });
      const inv = await insertDoc(db, s, { documentNumber: "S-T-4", salesDate: "2091-06-13", settlementUnitId: u.id });
      await insertDoc(db, s, { documentNumber: "S-T-5", salesDate: "2091-06-14", voidedAt: new Date() });
      await insertDoc(db, s, { documentNumber: "S-T-6", salesDate: "2091-07-01" });

      const docIds = async (o: Partial<SalesListFilter>) =>
        (await listSalesDocuments(filter({ view: "documents", ...o }), db)).rows.map((r) => r.id);
      const lineIds = async (o: Partial<SalesListFilter>) =>
        (await listSalesLines(filter(o), db)).rows.map((r) => r.id);
      expect(await docIds({})).toEqual([inv.id, cust.id, shipped.id, a.id]);
      expect(await docIds({ from: "2091-06-11", to: "2091-06-12" })).toEqual([cust.id, shipped.id]);
      expect(await docIds({ customerId: other })).toEqual([cust.id]);
      expect(await docIds({ shipping: "shipped" })).toEqual([shipped.id]);
      expect(await docIds({ settled: "settled" })).toEqual([inv.id]);
      expect(await docIds({ settled: "unsettled" })).toEqual([cust.id, shipped.id, a.id]);
      expect(await docIds({ unpriced: true })).toEqual([a.id]);
      expect(await lineIds({ unpriced: true })).toEqual([a.lineIds[1]]);
      expect(await lineIds({ shipping: "pending", customerId: s.customerId })).toEqual([inv.lineIds[0], ...a.lineIds]);
      expect(await listSalesCustomers(db)).toHaveLength(2);
    }));

  it("キーワードは文字どおり。% だけでは全件にならず、取引の項は全明細・明細の項はその明細", () =>
    withRollback(async (db) => {
      const s = await setupSales(db);
      const lit = await insertDoc(db, s, { documentNumber: "S-T-A", salesDate: "2091-06-01", memo: "50%_\\x" }, [
        {},
        {},
      ]);
      const plain = await insertDoc(db, s, { documentNumber: "S-T-B", salesDate: "2091-06-02", memo: "50xx" }, [
        { memo: "行メモ" },
        {},
      ]);
      const docs = async (q: string) =>
        (await listSalesDocuments(filter({ view: "documents", q }), db)).rows.map((r) => r.id);
      const lines = async (q: string) => (await listSalesLines(filter({ q }), db)).rows.map((r) => r.id);
      expect(await docs("50%_\\")).toEqual([lit.id]);
      expect(await docs("%")).toEqual([lit.id]);
      expect(await lines("50%_\\")).toHaveLength(2);
      // 明細のメモに当たれば、取引ごとは取引、明細ごとはその取引の全明細（仕入一覧と同じ）
      expect(await docs("行メモ")).toEqual([plain.id]);
      expect(await lines("行メモ")).toEqual(plain.lineIds);
      // 取引の項（販売番号）は全明細
      expect(await lines("s-t-b")).toHaveLength(2);
      // 件数の矛盾が無い
      const l = await listSalesLines(filter({ q: "行メモ" }), db);
      const d = await listSalesDocuments(filter({ view: "documents", q: "行メモ" }), db);
      expect(d.summary.count).toBe(1);
      expect(l.summary.count).toBe(2);
      expect(l.summary.taxExcluded).toBe(2000);
    }));

  it("品目名で当てた取引ごとと明細ごとが矛盾しない。請求番号でも当たる", () =>
    withRollback(async (db) => {
      const s = await setupSales(db);
      const doc = await insertDoc(db, s, { documentNumber: "S-T-C", salesDate: "2091-06-03" }, [{}, {}]);
      const name = (await listSalesLines(filter({}), db)).rows[0].title;
      const d = await listSalesDocuments(filter({ view: "documents", q: name }), db);
      const l = await listSalesLines(filter({ q: name }), db);
      expect(d.rows.map((r) => r.id)).toEqual([doc.id]);
      expect(l.rows.map((r) => r.documentId)).toEqual([doc.id, doc.id]);
      const [u] = await db
        .insert(settlementUnits)
        .values({
          side: "receivable",
          unitNumber: "I-ZZ-7",
          partnerId: s.customerId,
          name: "請求",
          issueDate: "2091-06-30",
          transferDueDate: "2091-07-31",
        })
        .returning({ id: settlementUnits.id });
      await db.update(salesDocuments).set({ settlementUnitId: u.id }).where(eq(salesDocuments.id, doc.id));
      expect((await listSalesDocuments(filter({ view: "documents", q: "zz-7" }), db)).rows).toHaveLength(1);
    }));

  it("行の値: 仕入先（紐づけは 1 度だけ・無ければ仕入元・どちらも無ければ -）・キャプション・加算・金額", () =>
    withRollback(async (db) => {
      const s = await setupSales(db, { allowsAuxiliaryQuantity: true });
      const p = await seedPurchaseLine(db, s, { gross: "1000" });
      const p2 = await seedPurchaseLine(db, s, { gross: "1000", partnerId: p.partnerId });
      const src = await seedPartner(db, { name: "仕入元T" });
      const x = await insertDoc(db, s, { documentNumber: "S-T-D", salesDate: "2091-06-04" }, [
        {},
        {},
        { mode: "inclusive", amount: 2000, unitPrice: "0" },
      ]);
      await db.insert(salesLineAllocations).values([
        { salesLineId: x.lineIds[0], purchaseLineId: p.purchaseLineId, quantity: "1", sortOrder: 1 },
        { salesLineId: x.lineIds[0], purchaseLineId: p2.purchaseLineId, quantity: "1", sortOrder: 2 },
      ]);
      const { id: auxType } = await seedAuxiliaryType(db, s.categoryId, "箱", "箱T");
      await db.insert(salesLineAuxiliaries).values({
        lineId: x.lineIds[0],
        auxiliaryQuantityTypeId: auxType,
        name: "箱",
        unitName: "箱T",
        quantity: "3",
      });
      await db.update(salesLines).set({ sourcePartnerId: src }).where(eq(salesLines.id, x.lineIds[1]));
      const { rows } = await listSalesLines(filter({}), db);
      expect(rows.map((r) => r.supplier)).toEqual([expect.any(String), "仕入元T", "-"]);
      expect(rows[0].supplier).not.toContain("、");
      expect(rows[0].caption).toContain("箱 3箱T");
      expect(rows.map((r) => r.amount)).toEqual(["外税 1,000 円", "外税 1,000 円", "内税 2,000 円"]);
      expect(rows[2].unitPrice).toBe("単価未入力");
      expect(rows[0]).toMatchObject({
        lineNo: 1,
        version: 1,
        surcharge: null,
        invoiced: false,
        shippingStatus: "pending",
      });
    }));

  it("加算の名と単価が行に出て、キーワードは加算の名にも当たる", () =>
    withRollback(async (db) => {
      const s = await setupSales(db);
      const x = await insertDoc(db, s, { documentNumber: "S-T-E", salesDate: "2091-06-06" }, [{}, {}]);
      await insertDoc(db, s, { documentNumber: "S-T-F", salesDate: "2091-06-07" });
      const [type] = await db
        .insert(surchargeTypes)
        .values({ itemCategoryId: s.categoryId, name: "特選ZQ", surchargeUnitPrice: 1200 })
        .returning({ id: surchargeTypes.id });
      await db
        .update(salesLines)
        .set({ surchargeTypeId: type.id, surchargeName: "特選ZQ", surchargeUnitPrice: 1200 })
        .where(eq(salesLines.id, x.lineIds[0]));
      const q = filter({ q: "zq" });
      const { rows } = await listSalesLines(q, db);
      expect(rows.map((r) => r.id)).toEqual(x.lineIds);
      expect(rows[0].surcharge).toBe("特選ZQ 1,200円");
      expect(rows[1].surcharge).toBeNull();
      expect((await listSalesDocuments({ ...q, view: "documents" }, db)).rows.map((r) => r.id)).toEqual([x.id]);
    }));

  it("取引ごとの詳細は「仕入先 品目」。仕入先が無ければ「- 品目」", () =>
    withRollback(async (db) => {
      const s = await setupSales(db);
      const src = await seedPartner(db, { name: "仕入元D" });
      const x = await insertDoc(db, s, { documentNumber: "S-T-G", salesDate: "2091-06-08" }, [{}, {}]);
      await db.update(salesLines).set({ sourcePartnerId: src }).where(eq(salesLines.id, x.lineIds[0]));
      const name = (await listSalesLines(filter({}), db)).rows[0].title;
      const { rows } = await listSalesDocuments(filter({ view: "documents" }), db);
      expect(rows[0].details.map((d) => d.title)).toEqual([`仕入元D ${name}`, `- ${name}`]);
    }));

  it("51 件で hasNext・2 ページ目に 1 件。最後より大きいページは空で、合計は全件。外税と内税が分かれる", () =>
    withRollback(async (db) => {
      const s = await setupSales(db);
      for (let i = 0; i < 51; i++) {
        await insertDoc(db, s, { documentNumber: `S-T-P${String(i).padStart(2, "0")}`, salesDate: "2091-06-05" }, [
          { mode: i === 0 ? "inclusive" : "exclusive", amount: i === 0 ? 700 : 1000 },
        ]);
      }
      for (const view of ["documents", "lines"] as const) {
        const list = view === "documents" ? listSalesDocuments : listSalesLines;
        const p1 = await list(filter({ view }), db);
        expect(p1.rows).toHaveLength(50);
        expect(p1.hasNext).toBe(true);
        const p2 = await list(filter({ view, page: 2 }), db);
        expect(p2.rows).toHaveLength(1);
        expect(p2.hasNext).toBe(false);
        const p3 = await list(filter({ view, page: 9 }), db);
        expect(p3.rows).toEqual([]);
        expect(p3.summary).toEqual({ count: 51, unconfirmedCount: 0, taxExcluded: 50000, taxIncluded: 700 });
      }
    }));
});
