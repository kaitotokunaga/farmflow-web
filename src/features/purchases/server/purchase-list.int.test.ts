// 責務: 仕入一覧の読み出し（絞り込み・ページ送り・合計）を実 Postgres で確かめる（ロールバックで後片付け）
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import type { Db } from "@/platform/db/client";
import {
  items,
  partners,
  purchaseDocuments,
  purchaseLineAuxiliaries,
  purchaseLines,
  settlementUnits,
  specs,
  units,
} from "@/platform/db/schema";
import {
  lineForm,
  purchaseForm,
  REDUCED,
  seedAuxiliaryType,
  seedCategory,
  seedPartner,
  USER,
} from "@/testing/purchase-fixtures";
import { withRollback } from "@/testing/with-rollback";

import { defaultListFilter, type PurchaseListFilter } from "../rules/purchase-list";
import { deletePurchase } from "./delete-purchase";
import { listPurchaseDocuments, listPurchaseLines, listPurchaseSuppliers } from "./purchase-list";
import { savePurchase } from "./save-purchase";

/** その月の 1 日〜末日の既定の条件に o を重ねる */
const filter = (month: string, o: Partial<PurchaseListFilter> = {}): PurchaseListFilter => ({
  ...defaultListFilter(`${month}-15`),
  ...o,
});

async function names(db: Db, specId: string) {
  const [r] = await db
    .select({ itemId: items.id, itemName: items.name, unitName: units.name })
    .from(specs)
    .innerJoin(items, eq(items.id, specs.itemId))
    .innerJoin(units, eq(units.id, items.unitId))
    .where(eq(specs.id, specId));
  return r;
}

type LineIn = {
  specId: string;
  quantity?: string | null;
  grossQuantity?: string | null;
  unitPrice?: string;
  unitPriceTaxMode?: "exclusive" | "inclusive";
  lineAmount?: number | null;
  partnerId?: string;
  memo?: string;
  internalMemo?: string;
};

/** 直接足す仕入（画面を通さずに値を決める）。明細の金額は既定で数量 × 単価 */
async function insertDoc(
  db: Db,
  d: {
    documentNumber: string;
    purchaseDate: string;
    partnerId: string;
    memo?: string;
    internalMemo?: string;
    settlementUnitId?: string;
  },
  lines: LineIn[],
): Promise<{ id: string; lineIds: string[] }> {
  const [doc] = await db
    .insert(purchaseDocuments)
    .values({ kind: "purchase", roundingMethod: "floor", ...d })
    .returning({ id: purchaseDocuments.id });
  const ls = await db
    .insert(purchaseLines)
    .values(
      lines.map((l, i) => {
        const quantity = l.quantity === undefined ? "1" : l.quantity;
        const unitPrice = l.unitPrice ?? "100";
        return {
          documentId: doc.id,
          lineNo: i + 1,
          specId: l.specId,
          partnerId: l.partnerId ?? d.partnerId,
          memo: l.memo,
          internalMemo: l.internalMemo,
          grossQuantity: l.grossQuantity === undefined ? (quantity ?? "1") : l.grossQuantity,
          inboundQuantity: quantity ?? "1",
          quantity,
          unitPrice,
          unitPriceTaxMode: l.unitPriceTaxMode ?? ("exclusive" as const),
          taxCategoryId: REDUCED,
          lineAmount:
            l.lineAmount !== undefined ? l.lineAmount : quantity === null ? null : Number(quantity) * Number(unitPrice),
        };
      }),
    )
    .returning({ id: purchaseLines.id, lineNo: purchaseLines.lineNo });
  return { id: doc.id, lineIds: ls.sort((a, b) => a.lineNo - b.lineNo).map((l) => l.id) };
}

describe("listPurchaseDocuments / listPurchaseLines", () => {
  it("区分の混ざった仕入は両方の区分に出て、明細ごとでは他区分の明細も出る。収穫・取消・期間外は出ない", () =>
    withRollback(async (db) => {
      const a = await seedCategory(db);
      const b = await seedCategory(db, { pricingMode: "weight_settlement" });
      const na = await names(db, a.specId);
      const nb = await names(db, b.specId);
      const partnerId = await seedPartner(db, {
        name: "仕入先リストT",
        phone: "011-000-0000",
        postalCode: "060-0001",
        address: "札幌市",
      });
      const mixed = await savePurchase(
        USER,
        purchaseForm({
          categoryId: a.categoryId,
          partnerId,
          purchaseDate: "2091-01-10",
          lines: [lineForm({ specId: a.specId, quantity: "2", unitPrice: "100" })],
        }),
        db,
      );
      await db.update(purchaseDocuments).set({ deliveryDate: "2091-01-12" }).where(eq(purchaseDocuments.id, mixed.id));
      // 旧から移した混在の仕入（画面からは作れないので直接足す）
      await db.insert(purchaseLines).values({
        documentId: mixed.id,
        lineNo: 2,
        specId: b.specId,
        partnerId,
        grossQuantity: "5",
        inboundQuantity: "5",
        unitPrice: "10",
        unitPriceTaxMode: "inclusive",
        taxCategoryId: REDUCED,
      });
      const onlyA = await savePurchase(
        USER,
        purchaseForm({
          categoryId: a.categoryId,
          partnerId,
          purchaseDate: "2091-01-20",
          lines: [lineForm({ specId: a.specId })],
        }),
        db,
      );
      await savePurchase(
        USER,
        purchaseForm({
          categoryId: a.categoryId,
          partnerId,
          purchaseDate: "2091-02-01",
          lines: [lineForm({ specId: a.specId })],
        }),
        db,
      );
      const voided = await savePurchase(
        USER,
        purchaseForm({
          categoryId: a.categoryId,
          partnerId,
          purchaseDate: "2091-01-15",
          lines: [lineForm({ specId: a.specId })],
        }),
        db,
      );
      await deletePurchase(USER, { id: voided.id, version: 1 }, db);
      const [harvest] = await db
        .insert(purchaseDocuments)
        .values({ kind: "harvest", documentNumber: "H-T-091", purchaseDate: "2091-01-05", roundingMethod: "floor" })
        .returning({ id: purchaseDocuments.id });
      await db.insert(purchaseLines).values({
        documentId: harvest.id,
        lineNo: 1,
        specId: a.specId,
        partnerId,
        inboundQuantity: "1",
        quantity: "1",
        unitPrice: "0",
        unitPriceTaxMode: "exclusive",
        taxCategoryId: REDUCED,
        lineAmount: 0,
      });

      const docsA = await listPurchaseDocuments(a.categoryId, filter("2091-01", { view: "documents" }), db);
      expect(docsA.hasNext).toBe(false);
      expect(docsA.rows.map((r) => r.id)).toEqual([onlyA.id, mixed.id]);
      expect(docsA.rows[1]).toEqual({
        id: mixed.id,
        documentNumber: mixed.documentNumber,
        purchaseDate: "2091-01-10",
        deliveryDate: "2091-01-12",
        partnerName: "仕入先リストT",
        partnerDetail: "011-000-0000 / 060-0001 / 札幌市",
        details: [
          { title: na.itemName, caption: `2${na.unitName}` },
          { title: nb.itemName, caption: `総重量 5${nb.unitName}／清算重量 未確定` },
        ],
        totalLines: ["未確定"],
        weightStatus: "unconfirmed",
        settled: false,
      });
      expect(docsA.rows[0]).toMatchObject({
        deliveryDate: null,
        totalLines: ["外税 1,000 円"],
        weightStatus: "not_applicable",
      });
      expect(
        (await listPurchaseDocuments(b.categoryId, filter("2091-01", { view: "documents" }), db)).rows.map((r) => r.id),
      ).toEqual([mixed.id]);

      const linesB = await listPurchaseLines(b.categoryId, filter("2091-01"), db);
      expect(linesB.rows.map((r) => [r.documentId, r.itemLabel])).toEqual([
        [mixed.id, na.itemName],
        [mixed.id, nb.itemName],
      ]);
    }));

  it("明細ごとの行の値: 品目：規格・キャプション・単価未入力・外税/内税の金額・重量ステータス・算入", () =>
    withRollback(async (db) => {
      const s = await seedCategory(db, { usesSpecs: true, allowsAuxiliaryQuantity: true });
      const ns = await names(db, s.specId);
      const [large] = await db
        .insert(specs)
        .values({ itemId: ns.itemId, name: "L", isBase: false })
        .returning({ id: specs.id });
      const w = await seedCategory(db, { pricingMode: "weight_settlement" });
      const nw = await names(db, w.specId);
      const box = await seedAuxiliaryType(db, s.categoryId, "箱", "箱T");
      const partnerId = await seedPartner(db, { name: "仕入先明細T" });
      const [u] = await db
        .insert(settlementUnits)
        .values({ side: "payable", unitNumber: "S-T-091", partnerId, name: "支払T", issueDate: "2091-02-28" })
        .returning({ id: settlementUnits.id });
      const doc = await insertDoc(
        db,
        { documentNumber: "P-T-0910201", purchaseDate: "2091-02-10", partnerId, settlementUnitId: u.id },
        [
          { specId: large.id, quantity: "1.5", unitPrice: "0", lineAmount: 0 },
          { specId: s.specId, quantity: "2", unitPrice: "12.25", unitPriceTaxMode: "inclusive", lineAmount: 24 },
          { specId: w.specId, grossQuantity: "10", quantity: "9.5", unitPrice: "100", lineAmount: 950 },
        ],
      );
      const [boxUnit] = await db.select({ name: units.name }).from(units).where(eq(units.id, box.unitId));
      await db.insert(purchaseLineAuxiliaries).values({
        lineId: doc.lineIds[0],
        auxiliaryQuantityTypeId: box.id,
        name: "箱",
        unitName: boxUnit.name,
        quantity: "3",
      });

      const r = await listPurchaseLines(s.categoryId, filter("2091-02"), db);
      expect(r.rows).toEqual([
        {
          id: doc.lineIds[0],
          documentId: doc.id,
          documentNumber: "P-T-0910201",
          purchaseDate: "2091-02-10",
          partnerName: "仕入先明細T",
          itemLabel: `${ns.itemName}：L`,
          caption: `1.5${ns.unitName}（箱 3${boxUnit.name}）`,
          unitPrice: "単価未入力",
          amount: "外税 0 円",
          weightStatus: "not_applicable",
          settled: true,
          flow: null,
        },
        expect.objectContaining({
          itemLabel: ns.itemName,
          caption: `2${ns.unitName}`,
          unitPrice: "12.25 円",
          amount: "内税 24 円",
        }),
        expect.objectContaining({
          itemLabel: nw.itemName,
          caption: `総重量 10${nw.unitName}／清算重量 9.5${nw.unitName}`,
          unitPrice: "100 円",
          amount: "外税 950 円",
          weightStatus: "confirmed",
        }),
      ]);
    }));

  it("仕入先ごとの流れのリンク: 在庫を仕入先で分ける区分の未確定の明細だけ、明細の仕入先・品目を持つ", () =>
    withRollback(async (db) => {
      const split = await seedCategory(db, { pricingMode: "weight_settlement", splitInventoryBySupplier: true });
      const plain = await seedCategory(db, { pricingMode: "weight_settlement" });
      const partnerId = await seedPartner(db);
      const doc = await insertDoc(db, { documentNumber: "P-T-0910401", purchaseDate: "2091-04-10", partnerId }, [
        { specId: split.specId, grossQuantity: "10", quantity: null },
        { specId: split.specId, grossQuantity: "10", quantity: "9" },
      ]);
      await insertDoc(db, { documentNumber: "P-T-0910402", purchaseDate: "2091-04-10", partnerId }, [
        { specId: plain.specId, grossQuantity: "10", quantity: null },
      ]);
      const { itemId } = await names(db, split.specId);
      const lines = await listPurchaseLines(split.categoryId, filter("2091-04"), db);
      expect(lines.rows.map((r) => [r.id, r.flow])).toEqual([
        [doc.lineIds[0], { partnerId, itemId }],
        [doc.lineIds[1], null],
      ]);
      const other = await listPurchaseLines(plain.categoryId, filter("2091-04"), db);
      expect(other.rows.map((r) => r.flow)).toEqual([null]);
    }));

  it("未確定は件数に入って金額に入らない。取引ごとは未確定の取引をまるごと、明細ごとは未確定の明細だけ金額から除く（WinUI SumConfirmed）", () =>
    withRollback(async (db) => {
      const w = await seedCategory(db, { pricingMode: "weight_settlement" });
      const st = await seedCategory(db);
      const partnerId = await seedPartner(db);
      await insertDoc(db, { documentNumber: "P-T-0910301", purchaseDate: "2091-03-10", partnerId }, [
        { specId: w.specId, grossQuantity: "10", quantity: null },
        { specId: st.specId, quantity: "3", unitPrice: "100" },
      ]);
      const docs = await listPurchaseDocuments(w.categoryId, filter("2091-03", { view: "documents" }), db);
      const lines = await listPurchaseLines(w.categoryId, filter("2091-03"), db);
      expect(docs.summary).toEqual({ count: 1, unconfirmedCount: 1, taxExcluded: 0, taxIncluded: 0 });
      expect(lines.summary).toEqual({ count: 2, unconfirmedCount: 1, taxExcluded: 300, taxIncluded: 0 });
    }));

  it("51 件で 2 ページになり、合計は 51 件分", () =>
    withRollback(async (db) => {
      const a = await seedCategory(db);
      const partnerId = await seedPartner(db);
      for (let i = 0; i < 51; i++) {
        await insertDoc(
          db,
          { documentNumber: `P-209104-T${String(i).padStart(3, "0")}`, purchaseDate: "2091-04-01", partnerId },
          [{ specId: a.specId, quantity: "1", unitPrice: "1" }],
        );
      }
      for (const list of [listPurchaseDocuments, listPurchaseLines]) {
        const p1 = await list(a.categoryId, filter("2091-04", { page: 1 }), db);
        const p2 = await list(a.categoryId, filter("2091-04", { page: 2 }), db);
        expect([p1.rows.length, p1.hasNext, p2.rows.length, p2.hasNext]).toEqual([50, true, 1, false]);
        expect(p1.rows[0].documentNumber).toBe("P-209104-T050");
        expect(p2.rows[0].documentNumber).toBe("P-209104-T000");
        expect(p2.summary).toEqual({ count: 51, unconfirmedCount: 0, taxExcluded: 51, taxIncluded: 0 });
        const far = await list(a.categoryId, filter("2091-04", { page: Number.MAX_SAFE_INTEGER }), db);
        expect([far.rows, far.hasNext, far.summary.count]).toEqual([[], false, 51]);
      }
    }));

  it("仕入先・算入・重量（取引ごとは取引、明細ごとは明細）・単価未入力で絞る", () =>
    withRollback(async (db) => {
      const w = await seedCategory(db, { pricingMode: "weight_settlement" });
      const st = await seedCategory(db);
      const p1 = await seedPartner(db);
      const p2 = await seedPartner(db);
      const [u] = await db
        .insert(settlementUnits)
        .values({ side: "payable", unitNumber: "S-T-0915", partnerId: p2, name: "支払T", issueDate: "2091-05-31" })
        .returning({ id: settlementUnits.id });
      // 重量未確定の明細 + 標準の明細
      const unconf = await insertDoc(db, { documentNumber: "P-T-0910501", purchaseDate: "2091-05-01", partnerId: p1 }, [
        { specId: w.specId, grossQuantity: "10", quantity: null },
        { specId: st.specId, quantity: "1", unitPrice: "0", lineAmount: 0 },
      ]);
      // 重量確定の明細だけ、算入済
      const conf = await insertDoc(
        db,
        { documentNumber: "P-T-0910502", purchaseDate: "2091-05-02", partnerId: p2, settlementUnitId: u.id },
        [{ specId: w.specId, grossQuantity: "10", quantity: "9" }],
      );
      // 標準の明細だけ（重量の区分の一覧に出すため重量の区分の取引にはしない）
      const std = await insertDoc(db, { documentNumber: "P-T-0910503", purchaseDate: "2091-05-03", partnerId: p1 }, [
        { specId: st.specId, quantity: "1" },
      ]);

      const docIds = async (o: Partial<PurchaseListFilter>, categoryId = w.categoryId) =>
        (await listPurchaseDocuments(categoryId, filter("2091-05", { view: "documents", ...o }), db)).rows.map(
          (r) => r.id,
        );
      const lineIds = async (o: Partial<PurchaseListFilter>, categoryId = w.categoryId) =>
        (await listPurchaseLines(categoryId, filter("2091-05", o), db)).rows.map((r) => r.id);

      expect(await docIds({ partnerId: p1 })).toEqual([unconf.id]);
      // 明細の仕入先でも当たる（WinUI 版と同じ）
      const p3 = await seedPartner(db);
      const viaLine = await insertDoc(
        db,
        { documentNumber: "P-T-0910504", purchaseDate: "2091-05-04", partnerId: p2 },
        [{ specId: w.specId, grossQuantity: "10", quantity: "9", partnerId: p3 }],
      );
      expect(await docIds({ partnerId: p3 })).toEqual([viaLine.id]);
      expect(await lineIds({ partnerId: p3 })).toEqual(viaLine.lineIds);
      await db.delete(purchaseLines).where(eq(purchaseLines.documentId, viaLine.id));
      await db.delete(purchaseDocuments).where(eq(purchaseDocuments.id, viaLine.id));
      expect(await docIds({ settled: "settled" })).toEqual([conf.id]);
      expect(await docIds({ settled: "unsettled" })).toEqual([unconf.id]);
      expect(await docIds({ weight: "unconfirmed" })).toEqual([unconf.id]);
      expect(await docIds({ weight: "confirmed" })).toEqual([conf.id]);
      expect(await docIds({ weight: "not_applicable" }, st.categoryId)).toEqual([std.id]);
      expect(await docIds({ unpriced: true }, st.categoryId)).toEqual([unconf.id]);

      expect(await lineIds({ weight: "unconfirmed" })).toEqual([unconf.lineIds[0]]);
      expect(await lineIds({ weight: "not_applicable" })).toEqual([unconf.lineIds[1]]);
      expect(await lineIds({ weight: "confirmed" })).toEqual(conf.lineIds);
      expect(await lineIds({ unpriced: true })).toEqual([unconf.lineIds[1]]);
      expect(await lineIds({ partnerId: p2 })).toEqual(conf.lineIds);
      expect(await lineIds({ settled: "unsettled" }, st.categoryId)).toEqual([std.lineIds[0], ...unconf.lineIds]);
    }));

  it("キーワードは仕入番号・仕入先名・メモ・社内メモ・明細のメモと社内メモの部分一致で、% と _ は文字として扱う", () =>
    withRollback(async (db) => {
      const a = await seedCategory(db);
      const p1 = await seedPartner(db, { name: "キーワード農園T" });
      const p2 = await seedPartner(db);
      const memo = await insertDoc(
        db,
        { documentNumber: "P-T-0910601", purchaseDate: "2091-06-01", partnerId: p2, memo: "100%_x" },
        [{ specId: a.specId }],
      );
      const named = await insertDoc(db, { documentNumber: "P-T-0910602", purchaseDate: "2091-06-02", partnerId: p1 }, [
        { specId: a.specId },
      ]);
      const numbered = await insertDoc(
        db,
        { documentNumber: "P-T-QQ-0603", purchaseDate: "2091-06-03", partnerId: p2, memo: "100x" },
        [{ specId: a.specId }],
      );
      const ids = async (q: string) =>
        (await listPurchaseDocuments(a.categoryId, filter("2091-06", { q }), db)).rows.map((r) => r.id);
      expect(await ids("0%_")).toEqual([memo.id]);
      expect(await ids("%")).toEqual([memo.id]);
      expect(await ids("_x")).toEqual([memo.id]);
      expect(await ids("農園")).toEqual([named.id]);
      expect(await ids("t-qq")).toEqual([numbered.id]);
      expect(await ids("\\")).toEqual([]);
      const internal = await insertDoc(
        db,
        { documentNumber: "P-T-0910604", purchaseDate: "2091-06-04", partnerId: p2, internalMemo: "社内イ" },
        [
          { specId: a.specId, memo: "明細ロ" },
          { specId: a.specId, internalMemo: "明細社内ハ" },
        ],
      );
      expect(await ids("社内イ")).toEqual([internal.id]);
      expect(await ids("明細ロ")).toEqual([internal.id]);
      expect(await ids("社内ハ")).toEqual([internal.id]);
      expect((await listPurchaseLines(a.categoryId, filter("2091-06", { q: "農園" }), db)).rows).toHaveLength(1);
    }));
});

describe("listPurchaseSuppliers", () => {
  it("listPurchaseSuppliers は仕入先だけを名前順に、停止も含めて返す", () =>
    withRollback(async (db) => {
      const b = await seedPartner(db, { name: "ん仕入先T2" });
      const a = await seedPartner(db, { name: "ん仕入先T1", isSuspended: true });
      const customer = await seedPartner(db, { name: "ん得意先T", isSupplier: false, isCustomer: true });
      // 自社は 1 件だけ持てる。無ければ足す
      const [own] = await db.select({ id: partners.id }).from(partners).where(eq(partners.isSystemCompany, true));
      const self = own?.id ?? (await seedPartner(db, { name: "ん自社T", isSystemCompany: true }));
      const list = await listPurchaseSuppliers(db);
      const ids = list.map((p) => p.id);
      expect(ids).not.toContain(self);
      expect(ids).toContain(a);
      expect(ids).not.toContain(customer);
      expect(ids.indexOf(a)).toBe(ids.indexOf(b) - 1);
      expect(list.find((p) => p.id === b)).toEqual({ id: b, name: "ん仕入先T2" });
    }));
});
