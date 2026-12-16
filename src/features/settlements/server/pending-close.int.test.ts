// 責務: 締め待ちの読み取り（取引先 × 区分の行・期間より前・単価 0 の明細の数）を実 Postgres で確かめる。日付は他のテストと重ならない 2094-01〜04
import { and, eq } from "drizzle-orm";
import { describe, expect, test } from "vitest";

import { savePurchase, saveHarvest } from "@/features/purchases";
import type { Db } from "@/platform/db/client";
import { itemCategories, purchaseDocuments, purchaseLines, roundingRules, salesLines } from "@/platform/db/schema";
import {
  harvestForm,
  harvestLine,
  insertSale,
  lineForm,
  purchaseForm,
  seedCategory,
  seedHarvestCategory,
  seedPartner,
  USER,
} from "@/testing/purchase-fixtures";
import { seedPurchaseLine } from "@/testing/sales-fixtures";
import { seedPurchase, settlementForm } from "@/testing/settlement-fixtures";
import { withRollback } from "@/testing/with-rollback";

import { pendingRowText } from "../rules/auto-create";
import { countUnpricedLines, listPendingClose, pendingDocumentsWhere, type PendingCloseRow } from "./pending-close";
import { saveSettlementUnit } from "./save-settlement-unit";

const FROM = "2094-03-01";
const TO = "2094-03-31";
const payable = { side: "payable" as const, from: FROM, to: TO };
const receivable = { side: "receivable" as const, from: FROM, to: TO };

/** 他のデータに左右されないよう、このテストの取引先の行だけを見る */
const of = (rows: PendingCloseRow[], partnerIds: string[]) => rows.filter((r) => partnerIds.includes(r.partnerId));
const keys = (rows: PendingCloseRow[]) => rows.map((r) => [r.partnerId, r.categoryId]);

const customer = (db: Db, name?: string) =>
  seedPartner(db, { isCustomer: true, isSupplier: false, ...(name ? { name } : {}) });
const sale = (db: Db, customerId: string, salesDate: string, lines: Parameters<typeof insertSale>[2], voided = false) =>
  insertSale(db, { documentNumber: `PC-${crypto.randomUUID().slice(0, 8)}`, salesDate, customerId, voided }, lines);
const line = (specId: string, quantity: string, o: Partial<Parameters<typeof insertSale>[2][number]> = {}) => ({
  specId,
  sourcePartnerId: null,
  quantity,
  ...o,
});

describe("listPendingClose（支払）", () => {
  test("行は取引先 × 明細の区分。収穫・ヘッダの仕入先が空・取り消し・支払に入った仕入は出ない", async () => {
    await withRollback(async (db) => {
      const imo = await seedCategory(db);
      const weight = await seedCategory(db, { sortOrder: 1 });
      const S = await seedPartner(db);
      const T = await seedPartner(db);
      await seedPurchase(db, imo, { partnerId: S, date: "2094-03-10" });
      await seedPurchase(db, weight, { partnerId: T, date: "2094-03-11" });

      // 収穫（区分ごと出ない）
      const harvest = await seedHarvestCategory(db);
      await saveHarvest(
        USER,
        harvestForm({ purchaseDate: "2094-03-10", lines: [harvestLine({ specId: harvest.specId })] }),
        db,
      );
      // ヘッダの仕入先が空の仕入
      const headless = await seedCategory(db);
      const h = await seedPurchase(db, headless, { partnerId: S, date: "2094-03-10" });
      await db.update(purchaseDocuments).set({ partnerId: null }).where(eq(purchaseDocuments.id, h.id));
      // 明細の仕入先は S、ヘッダは T の仕入 → T の行だけ
      const lineOnly = await seedCategory(db, { sortOrder: 2 });
      const lo = await seedPurchase(db, lineOnly, { partnerId: S, date: "2094-03-12" });
      await db.update(purchaseDocuments).set({ partnerId: T }).where(eq(purchaseDocuments.id, lo.id));
      // 取り消した仕入・支払に入った仕入
      const gone = await seedCategory(db);
      const v = await seedPurchase(db, gone, { partnerId: S, date: "2094-03-10" });
      await db.update(purchaseDocuments).set({ voidedAt: new Date() }).where(eq(purchaseDocuments.id, v.id));
      await db.insert(roundingRules).values({ target: "payable", method: "floor", effectiveFrom: "2094-01-01" });
      const settled = await seedPurchase(db, gone, { partnerId: S, date: "2094-03-10" });
      await saveSettlementUnit(
        USER,
        settlementForm({ side: "payable", partnerId: S, issueDate: "2094-03-31", documentIds: [settled.id] }),
        db,
      );

      const { rows } = await listPendingClose(payable, db);
      expect(keys(of(rows, [S, T]))).toEqual([
        [S, imo.categoryId],
        [T, weight.categoryId],
        [T, lineOnly.categoryId],
      ]);
      expect(rows.some((r) => [harvest.categoryId, headless.categoryId, gone.categoryId].includes(r.categoryId))).toBe(
        false,
      );
    });
  });

  test("未確定の明細だけの仕入は 0 円・未確定 1 件。確定済みと未確定が同じ区分なら未確定の金額は入らない", async () => {
    await withRollback(async (db) => {
      const w = await seedCategory(db, { pricingMode: "weight_settlement" });
      const S = await seedPartner(db);
      const U = await seedPartner(db);
      await seedPurchaseLine(db, w, { gross: "100", date: "2094-03-05", partnerId: S });
      await savePurchase(
        USER,
        purchaseForm({
          categoryId: w.categoryId,
          partnerId: U,
          purchaseDate: "2094-03-06",
          lines: [
            lineForm({ specId: w.specId, pricingMode: "weight_settlement", quantity: "50", grossQuantity: "60" }),
            lineForm({ specId: w.specId, pricingMode: "weight_settlement", quantity: "", grossQuantity: "100" }),
          ],
        }),
        db,
      );

      const [s, u] = of((await listPendingClose(payable, db)).rows, [S, U]);
      expect(s).toMatchObject({ partnerId: S, documentCount: 1, taxExcluded: 0, taxIncluded: 0, unconfirmedCount: 1 });
      expect(pendingRowText("payable", s)).toBe("仕入 1 件 / 外税 0 円（うち未確定 1 件）");
      // 未確定の明細を持つ伝票は金額をまるごと外す（WinUI の一覧のサマリ・ホームと同じ）
      expect(u).toMatchObject({ partnerId: U, documentCount: 1, taxExcluded: 0, unconfirmedCount: 1 });
      expect(pendingRowText("payable", u)).toBe("仕入 1 件 / 外税 0 円（うち未確定 1 件）");
    });
  });

  test("確定の芋の明細と未確定の苗の明細を持つ仕入は、両方の行で未確定・金額 0", async () => {
    await withRollback(async (db) => {
      const imo = await seedCategory(db, { sortOrder: 1 });
      const nae = await seedCategory(db, { pricingMode: "weight_settlement", sortOrder: 2 });
      const V = await seedPartner(db);
      const p = await savePurchase(
        USER,
        purchaseForm({
          categoryId: nae.categoryId,
          partnerId: V,
          purchaseDate: "2094-03-06",
          lines: [
            lineForm({ specId: nae.specId, pricingMode: "weight_settlement", quantity: "50", grossQuantity: "60" }),
            lineForm({ specId: nae.specId, pricingMode: "weight_settlement", quantity: "", grossQuantity: "100" }),
          ],
        }),
        db,
      );
      // 確定の 1 行目を芋の規格に替える（区分の混ざる移行データ）
      await db
        .update(purchaseLines)
        .set({ specId: imo.specId })
        .where(and(eq(purchaseLines.documentId, p.id), eq(purchaseLines.lineNo, 1)));

      const unconfirmed = { documentCount: 1, taxExcluded: 0, taxIncluded: 0, unconfirmedCount: 1 };
      expect(of((await listPendingClose(payable, db)).rows, [V])).toMatchObject([
        { categoryId: imo.categoryId, ...unconfirmed },
        { categoryId: nae.categoryId, ...unconfirmed },
      ]);
    });
  });
});

describe("listPendingClose（請求）", () => {
  test("期間の両端を含み期間外は出ない。未出荷は出て、取り消した販売は出ない", async () => {
    await withRollback(async (db) => {
      const c = await seedCategory(db);
      const C = await customer(db);
      for (const d of ["2094-02-28", "2094-03-01", "2094-03-31", "2094-04-01"])
        await sale(db, C, d, [line(c.specId, "1")]);
      await sale(db, C, "2094-03-10", [line(c.specId, "1")], true);

      const [r, ...rest] = of((await listPendingClose(receivable, db)).rows, [C]);
      expect(rest).toEqual([]);
      expect(r).toMatchObject({ categoryId: c.categoryId, documentCount: 2, oldestDate: "2094-03-01" });
    });
  });

  test("請求に入った販売は出ない（SettlementAutoCreateTests:61-76）", async () => {
    await withRollback(async (db) => {
      const c = await seedCategory(db);
      const C = await customer(db);
      const [billedLine] = await sale(db, C, "2094-03-10", [line(c.specId, "1")]);
      const [doc] = await db
        .select({ id: salesLines.documentId })
        .from(salesLines)
        .where(eq(salesLines.id, billedLine));
      await db.insert(roundingRules).values({ target: "receivable", method: "floor", effectiveFrom: "2094-01-01" });
      await saveSettlementUnit(
        USER,
        settlementForm({ side: "receivable", partnerId: C, issueDate: "2094-03-31", documentIds: [doc.id] }),
        db,
      );

      expect(of((await listPendingClose(receivable, db)).rows, [C])).toEqual([]);
    });
  });

  test("金額は単価税区分で分け、区分が混ざる販売は両方の行に 1 件ずつ", async () => {
    await withRollback(async (db) => {
      const shizai = await seedCategory(db, { sortOrder: 1 });
      const imo = await seedCategory(db, { sortOrder: 2 });
      const nae = await seedCategory(db, { sortOrder: 3 });
      const C = await customer(db);
      await sale(db, C, "2094-03-05", [line(shizai.specId, "80")]);
      await sale(db, C, "2094-03-06", [line(shizai.specId, "11", { unitPriceTaxMode: "inclusive" })]);
      await sale(db, C, "2094-03-07", [line(imo.specId, "3"), line(nae.specId, "5")]);

      expect(of((await listPendingClose(receivable, db)).rows, [C])).toMatchObject([
        { categoryId: shizai.categoryId, documentCount: 2, taxExcluded: 8000, taxIncluded: 1100, unconfirmedCount: 0 },
        { categoryId: imo.categoryId, documentCount: 1, taxExcluded: 300, taxIncluded: 0 },
        { categoryId: nae.categoryId, documentCount: 1, taxExcluded: 500, taxIncluded: 0 },
      ]);
    });
  });

  test("並びは取引先の最古 → 取引先名（コード順）→ 区分の並び順。停止した区分も出る", async () => {
    await withRollback(async (db) => {
      const imo = await seedCategory(db, { sortOrder: 1 });
      const nae = await seedCategory(db, { sortOrder: 2 });
      const shizai = await seedCategory(db, { sortOrder: 3 });
      const P1 = await customer(db);
      const P2 = await customer(db);
      const tag = crypto.randomUUID().slice(0, 8);
      const lower = await customer(db, `a-${tag}`);
      const upper = await customer(db, `B-${tag}`);
      await sale(db, P1, "2094-03-05", [line(imo.specId, "1")]);
      await sale(db, P1, "2094-03-02", [line(nae.specId, "1")]);
      await sale(db, P2, "2094-03-03", [line(shizai.specId, "1")]);
      await sale(db, lower, "2094-03-04", [line(imo.specId, "1")]);
      await sale(db, upper, "2094-03-04", [line(imo.specId, "1")]);
      await db.update(itemCategories).set({ isSuspended: true }).where(eq(itemCategories.id, imo.categoryId));

      const rows = of((await listPendingClose(receivable, db)).rows, [P1, P2, lower, upper]);
      expect(keys(rows)).toEqual([
        [P1, imo.categoryId],
        [P1, nae.categoryId],
        [P2, shizai.categoryId],
        [upper, imo.categoryId],
        [lower, imo.categoryId],
      ]);
      expect(rows.map((r) => r.oldestDate)).toEqual([
        "2094-03-05",
        "2094-03-02",
        "2094-03-03",
        "2094-03-04",
        "2094-03-04",
      ]);
    });
  });

  test("期間より前の未算入の件数と最古。無ければ null", async () => {
    await withRollback(async (db) => {
      const c = await seedCategory(db);
      const C = await customer(db);
      await sale(db, C, "2094-02-10", [line(c.specId, "1")]);
      await sale(db, C, "2094-01-20", [line(c.specId, "1")]);

      expect((await listPendingClose(receivable, db)).before).toEqual({ count: 2, oldestDate: "2094-01-20" });
      expect((await listPendingClose({ ...receivable, from: "1900-01-01" }, db)).before).toBeNull();
    });
  });
});

describe("pendingDocumentsWhere", () => {
  test("その side の表だけで行ロックに使える。空の取引先は何も選ばない", async () => {
    await withRollback(async (db) => {
      const c = await seedCategory(db);
      const S = await seedPartner(db);
      const p = await seedPurchase(db, c, { partnerId: S, date: "2094-03-10" });
      const lock = (partnerIds: string[]) =>
        db
          .select({ id: purchaseDocuments.id })
          .from(purchaseDocuments)
          .where(pendingDocumentsWhere("payable", { from: FROM, to: TO }, partnerIds))
          .for("update");
      expect(await lock([S])).toEqual([{ id: p.id }]);
      expect(await lock([])).toEqual([]);
    });
  });
});

describe("countUnpricedLines", () => {
  test("選んだ区分の明細を持つ仕入の明細ぜんぶの単価 0 を数える。区分は取引先ごと", async () => {
    await withRollback(async (db) => {
      const imo = await seedCategory(db);
      const nae = await seedCategory(db);
      const S = await seedPartner(db);
      const T = await seedPartner(db);
      const zero = (specId: string) => lineForm({ specId, unitPrice: "0" });
      // 芋と苗の明細（どちらも単価 0）の仕入。2 行目を苗の規格に替える
      const mixed = await savePurchase(
        USER,
        purchaseForm({
          categoryId: imo.categoryId,
          partnerId: S,
          purchaseDate: "2094-03-10",
          lines: [zero(imo.specId), zero(imo.specId)],
        }),
        db,
      );
      await db
        .update(purchaseLines)
        .set({ specId: nae.specId })
        .where(and(eq(purchaseLines.documentId, mixed.id), eq(purchaseLines.lineNo, 2)));
      await seedPurchase(db, nae, { partnerId: S, date: "2094-03-11", unitPrice: "0" });
      await seedPurchase(db, imo, { partnerId: T, date: "2094-03-12", unitPrice: "0" });

      const count = (selections: { partnerId: string; categoryIds: string[] }[]) =>
        countUnpricedLines({ ...payable, selections, importCarryovers: true }, db);
      expect(await count([{ partnerId: S, categoryIds: [imo.categoryId] }])).toBe(2);
      expect(
        await count([
          { partnerId: S, categoryIds: [imo.categoryId] },
          { partnerId: T, categoryIds: [nae.categoryId] },
        ]),
      ).toBe(2);
      expect(await count([])).toBe(0);
    });
  });
});
