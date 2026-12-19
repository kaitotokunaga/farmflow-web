// 責務: ホーム（やること）の読み取りを実 Postgres で確かめる。各項目の数字が押した先の読み取りと同じこと・Review Focus 1・2・5・WinUI のダッシュボードの期待値（DashboardCashServiceTests・CashDisplayAndNotificationTests）。日付は他のテストと重ならない 2089
import { eq } from "drizzle-orm";
import { describe, expect, test } from "vitest";

import { formatYen } from "@/core/decimal";
import { totalLines } from "@/core/document-amounts";
import { ALL_PERIOD } from "@/core/list-query";
import type { DateOnly } from "@/core/primitives";
import { listInventoryCards } from "@/features/inventory";
import { listPartnerSummaries, sumPartnerSummaries } from "@/features/partners";
import {
  countOpenPurchaseDrafts,
  listPurchaseDocuments,
  saveHarvest,
  savePurchase,
  savePurchaseDraft,
} from "@/features/purchases";
import {
  countOpenOrders,
  getOrderBoard,
  listSalesDocuments,
  SaveSalesOrderInput,
  saveSalesOrder,
} from "@/features/sales";
import {
  listPendingClose,
  listSettlementBoard,
  listSettlementUnits,
  postCash,
  saveSettlementUnit,
} from "@/features/settlements";
import type { Db } from "@/platform/db/client";
import { settlementUnits } from "@/platform/db/schema";
import { invAdjust, invCategory, invItem, invPurchase, invSpec } from "@/testing/inventory-fixtures";
import {
  draftForm,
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
import { seedCash, seedOffsetParties, seedPurchase, settlementForm, STANDARD } from "@/testing/settlement-fixtures";
import { withRollback } from "@/testing/with-rollback";

import type { TodoItem } from "../rules/todo";
import { readHomeTodos } from "./home-todos";
import { HOME_FILTERS } from "./todo-filters";

const TODAY = "2089-06-30" as DateOnly;
const DATE = "2089-06-01";
const read = async (db: Db) => {
  const items = await readHomeTodos(TODAY, db);
  return { items, get: (key: string): TodoItem | undefined => items.find((i) => i.key === key) };
};
const sale = (
  db: Db,
  customerId: string,
  specId: string,
  o: { date?: string; mode?: "exclusive" | "inclusive"; quantity?: string; unitPrice?: string } = {},
) =>
  insertSale(db, { documentNumber: `S-${crypto.randomUUID().slice(0, 8)}`, salesDate: o.date ?? DATE, customerId }, [
    {
      specId,
      sourcePartnerId: null,
      quantity: o.quantity ?? "10",
      unitPrice: o.unitPrice ?? "100",
      unitPriceTaxMode: o.mode ?? "exclusive",
    },
  ]);
/** 清算重量が未確定の仕入 1 件（重量規格・清算重量なし） */
async function unconfirmedPurchase(db: Db, c: { categoryId: string; specId: string }, partnerId: string) {
  return savePurchase(
    USER,
    purchaseForm({
      categoryId: c.categoryId,
      partnerId,
      purchaseDate: DATE,
      lines: [
        lineForm({
          specId: c.specId,
          pricingMode: "weight_settlement",
          quantity: "",
          grossQuantity: "40",
          unitPrice: "80",
        }),
      ],
    }),
    db,
  );
}
const payableUnit = async (db: Db, partnerId: string, documentId: string) =>
  (
    await saveSettlementUnit(
      USER,
      settlementForm({ side: "payable", partnerId, documentIds: [documentId], issueDate: DATE }),
      db,
    )
  ).id;

describe("readHomeTodos", () => {
  test("データが 1 件も無ければ空（例外にならない）", async () => {
    await withRollback(async (db) => {
      expect(await readHomeTodos(TODAY, db)).toEqual([]);
    });
  });

  test("各項目の数字は押した先の読み取りと同じ", async () => {
    await withRollback(async (db) => {
      // 締め待ち: 得意先 C（外税 1,000・別区分の内税 1,200）、仕入先 S（外税 1,000・清算重量未確定 1・単価 0 の 1）
      const k1 = await seedCategory(db);
      const k2 = await seedCategory(db);
      const w = await seedCategory(db, { pricingMode: "weight_settlement" });
      const c = await seedPartner(db, { isSupplier: false, isCustomer: true });
      await sale(db, c, k1.specId);
      await sale(db, c, k2.specId, { mode: "inclusive", unitPrice: "120" });
      const s = await seedPartner(db);
      await seedPurchase(db, k1, { partnerId: s, date: DATE, taxCategoryId: STANDARD });
      await unconfirmedPurchase(db, w, s);
      await seedPurchase(db, k2, { partnerId: s, date: DATE, unitPrice: "0" });
      // 精算の表: X は受け取る 3,500・払う 6,000（89-01-31。60 日より前）
      const x = await seedOffsetParties(db, "2089");
      await x.receivable("35");
      await x.payable("60");
      // 未充当: C に入金 500、S に出金 300
      await seedCash(db, { side: "receivable", partnerId: c, amount: 500, entryDate: DATE });
      await seedCash(db, { side: "payable", partnerId: s, amount: 300, entryDate: DATE });

      const { items, get } = await read(db);

      const pendingR = (await listPendingClose(HOME_FILTERS.closing("receivable", TODAY), db)).rows;
      expect(get("pending-receivable")).toMatchObject({
        count: 1,
        amountLines: totalLines({ taxExcluded: 1000, taxIncluded: 1200, unconfirmed: false }),
        note: null,
      });
      expect(new Set(pendingR.map((r) => r.partnerId))).toEqual(new Set([c]));
      const pendingP = (await listPendingClose(HOME_FILTERS.closing("payable", TODAY), db)).rows;
      expect(get("pending-payable")).toMatchObject({
        count: 1,
        amountLines: totalLines({
          taxExcluded: pendingP.reduce((a, r) => a + r.taxExcluded, 0),
          taxIncluded: pendingP.reduce((a, r) => a + r.taxIncluded, 0),
          unconfirmed: false,
        }),
        note: "（清算重量未確定あり）",
      });
      expect(pendingP.reduce((a, r) => a + r.taxExcluded, 0)).toBe(1000);

      const board = await listSettlementBoard(db);
      expect(get("board-receivable")).toMatchObject({ count: 1, amountLines: [formatYen(3500)] });
      expect(get("board-payable")).toMatchObject({ count: 1, amountLines: [formatYen(6000)] });
      expect(board.filter((b) => b.receivable > 0).reduce((a, b) => a + b.receivable, 0)).toBe(3500);
      expect(board.filter((b) => b.payable > 0).reduce((a, b) => a + b.payable, 0)).toBe(6000);
      expect(get(`overdue-${x.partnerId}`)).toMatchObject({ count: 1, note: "最古 2089/01/31" });

      for (const side of ["receivable", "payable"] as const)
        for (const [key, status] of [
          ["needs-settlement", "needs_settlement"],
          ["undelivered", "undelivered"],
          ["needs-redelivery", "needs_redelivery"],
        ] as const) {
          const { rows } = await listSettlementUnits(side, HOME_FILTERS.unit(status), db);
          expect(get(`unit-${key}-${side}`)?.count ?? 0).toBe(rows.length);
        }
      expect(get("unit-undelivered-receivable")?.count).toBe(1);
      expect(get("unit-undelivered-payable")?.count).toBe(1);

      const docs = (categoryId: string, f: (typeof HOME_FILTERS)["purchaseWeight" | "purchaseUnpriced"]) =>
        listPurchaseDocuments(categoryId, f, db).then((p) => p.summary.count);
      expect(get(`purchase-weight-${w.categoryId}`)?.count).toBe(1);
      expect(await docs(w.categoryId, HOME_FILTERS.purchaseWeight)).toBe(1);
      expect(get(`purchase-unpriced-${k2.categoryId}`)?.count).toBe(1);
      expect(await docs(k2.categoryId, HOME_FILTERS.purchaseUnpriced)).toBe(1);
      expect(
        items
          .filter((i) => i.key.startsWith("purchase-"))
          .map((i) => i.key)
          .sort(),
      ).toEqual([`purchase-weight-${w.categoryId}`, `purchase-unpriced-${k2.categoryId}`].sort());

      const unshipped = await listSalesDocuments(HOME_FILTERS.salesUnshipped, db);
      expect(get("sales-unshipped")?.count).toBe(unshipped.summary.count);
      expect(unshipped.summary.count).toBe(3); // C の 2 件と X の請求の 1 件

      const summaries = await listPartnerSummaries({ partnerId: null, purchase: "all", sales: "all", q: "" }, db);
      const totals = await sumPartnerSummaries(db);
      expect(totals).toMatchObject({ depositBalance: 500, prepaidBalance: 300 });
      expect(get("unapplied-deposit")).toMatchObject({ count: 1, amountLines: [formatYen(500)] });
      expect(get("unapplied-prepaid")).toMatchObject({ count: 1, amountLines: [formatYen(300)] });
      expect(summaries.filter((p) => p.depositBalance > 0).map((p) => p.depositBalance)).toEqual([500]);
      expect(summaries.filter((p) => p.prepaidBalance > 0).map((p) => p.prepaidBalance)).toEqual([300]);
    });
  });

  test("清算重量未確定の支払だけがある取引先は、出金待ちの件数・金額に入らない（Review Focus 1）", async () => {
    await withRollback(async (db) => {
      const z = await seedOffsetParties(db, "2089");
      await z.payable("");
      expect((await listSettlementBoard(db)).find((b) => b.partnerId === z.partnerId)?.payable).toBe(0);
      const { get } = await read(db);
      expect(get("board-payable")).toBeUndefined();

      const y = await seedOffsetParties(db, "2089");
      await y.payable("40");
      expect((await read(db)).get("board-payable")).toMatchObject({ count: 1, amountLines: [formatYen(4000)] });
    });
  });

  test("受注は開いている数と不足の行の数（押した先 /orders の表と同じ）、仕入の下書きは開いている数", async () => {
    await withRollback(async (db) => {
      const short = await seedCategory(db);
      const enough = await seedCategory(db);
      const partnerId = await seedPartner(db, { isSupplier: false, isCustomer: true });
      const supplier = await seedPartner(db);
      await invPurchase(db, { partnerId: supplier, date: DATE, createdAt: "2089-06-01T00:00:00Z" }, [
        { specId: short.specId, quantity: "5" },
        { specId: enough.specId, quantity: "100" },
      ]);
      const order = (c: { categoryId: string; specId: string }, quantity: string) =>
        saveSalesOrder(
          USER,
          SaveSalesOrderInput.parse({
            id: null,
            partnerId,
            categoryId: c.categoryId,
            specId: c.specId,
            quantity,
            dueDate: "",
            memo: "",
          }),
          db,
        );
      await order(short, "10");
      await order(short, "");
      await order(enough, "20");
      await savePurchaseDraft(USER, draftForm({ categoryId: short.categoryId, partnerId: supplier }), db);

      const { get } = await read(db);
      const shortage = (await getOrderBoard(db)).rows.filter((r) => r.shortage !== null).length;
      expect(shortage).toBe(1);
      expect(get("orders")).toMatchObject({
        title: "受注",
        count: await countOpenOrders(db),
        note: `不足 ${shortage} 件`,
        href: "/orders",
      });
      expect(get("orders")?.count).toBe(3);
      expect(get("purchase-drafts")).toMatchObject({
        title: "仕入の下書き",
        count: await countOpenPurchaseDrafts(db),
        href: "/purchases/drafts",
      });
      expect(get("purchase-drafts")?.count).toBe(1);
    });
  });

  test("今日より後の日付の販売は、請求の締め待ちに入らない（Review Focus 2）", async () => {
    await withRollback(async (db) => {
      const k = await seedCategory(db);
      const d = await seedPartner(db, { isSupplier: false, isCustomer: true });
      await sale(db, d, k.specId, { date: "2089-07-01" });
      const all = await listPendingClose({ side: "receivable", from: ALL_PERIOD.from, to: ALL_PERIOD.to }, db);
      expect(all.rows.map((r) => r.partnerId)).toEqual([d]);
      expect((await read(db)).get("pending-receivable")).toBeUndefined();

      await sale(db, d, k.specId, { date: TODAY });
      expect((await read(db)).get("pending-receivable")).toMatchObject({
        count: 1,
        amountLines: totalLines({ taxExcluded: 1000, taxIncluded: 0, unconfirmed: false }),
      });
    });
  });
});

// WinUI 版 FarmFlow.Domain.Tests/DashboardCashServiceTests.cs。行の一覧だけを見る検証は落とした（ホームは件数と合計だけ）
describe("DashboardCashServiceTests", () => {
  test("Unincluded_purchase_is_not_in_unpaid_and_harvest_is_excluded", async () => {
    await withRollback(async (db) => {
      const k = await seedCategory(db);
      const s = await seedPartner(db);
      await seedPurchase(db, k, { partnerId: s, date: DATE });
      const h = await seedHarvestCategory(db);
      await saveHarvest(
        USER,
        harvestForm({ purchaseDate: DATE, lines: [harvestLine({ specId: h.specId, quantity: "5", unitPrice: "0" })] }),
        db,
      );

      const { get } = await read(db);
      expect(get("pending-payable")).toMatchObject({
        count: 1,
        amountLines: totalLines({ taxExcluded: 1000, taxIncluded: 0, unconfirmed: false }),
      });
      expect(get("board-payable")).toBeUndefined();
    });
  });

  test("Unpaid_settlement_lists_target_amount_and_remain_total", async () => {
    await withRollback(async (db) => {
      const k = await seedCategory(db);
      const s = await seedPartner(db);
      const p = await seedPurchase(db, k, { partnerId: s, date: DATE });
      const unitId = await payableUnit(db, s, p.id);
      const [{ targetAmount }] = await db
        .select({ targetAmount: settlementUnits.targetAmount })
        .from(settlementUnits)
        .where(eq(settlementUnits.id, unitId));

      const { get } = await read(db);
      expect(get("pending-payable")).toBeUndefined();
      expect(targetAmount).toBeGreaterThan(0);
      expect(get("board-payable")).toMatchObject({ count: 1, amountLines: [formatYen(targetAmount)] });
    });
  });

  test("Unconfirmed_payable_appears_in_list_but_not_in_amount_total", async () => {
    await withRollback(async (db) => {
      const k = await seedCategory(db);
      const w = await seedCategory(db, { pricingMode: "weight_settlement" });
      const s = await seedPartner(db);
      const unconfirmed = await unconfirmedPurchase(db, w, s);
      await payableUnit(db, s, unconfirmed.id);
      const confirmed = await seedPurchase(db, k, { partnerId: s, date: DATE });
      const confirmedId = await payableUnit(db, s, confirmed.id);
      const [{ targetAmount }] = await db
        .select({ targetAmount: settlementUnits.targetAmount })
        .from(settlementUnits)
        .where(eq(settlementUnits.id, confirmedId));

      const { get } = await read(db);
      expect(get("board-payable")).toMatchObject({ count: 1, amountLines: [formatYen(targetAmount)] });
    });
  });

  test("Unapplied_receipt_appears_on_customer_card", async () => {
    await withRollback(async (db) => {
      const x = await seedOffsetParties(db, "2089");
      const unitId = await x.receivable("10");
      await postCash(USER, { unitId, side: "receivable", amount: 1500, entryDate: DATE, memo: "" }, db);

      const { get } = await read(db);
      expect(get("board-receivable")).toBeUndefined();
      expect(get("unapplied-deposit")).toMatchObject({ count: 1, amountLines: [formatYen(500)] });
    });
  });

  test("Unincluded_totals_keep_inclusive_separate", async () => {
    await withRollback(async (db) => {
      const k = await seedCategory(db);
      const s = await seedPartner(db);
      await savePurchase(
        USER,
        purchaseForm({
          categoryId: k.categoryId,
          partnerId: s,
          purchaseDate: DATE,
          lines: [lineForm({ specId: k.specId, quantity: "1", unitPrice: "800", unitPriceTaxMode: "inclusive" })],
        }),
        db,
      );
      const c = await seedPartner(db, { isSupplier: false, isCustomer: true });
      await sale(db, c, k.specId, { quantity: "1", unitPrice: "1200", mode: "inclusive" });

      const { get } = await read(db);
      expect(get("pending-payable")?.amountLines).toEqual(
        totalLines({ taxExcluded: 0, taxIncluded: 800, unconfirmed: false }),
      );
      expect(get("pending-receivable")?.amountLines).toEqual(
        totalLines({ taxExcluded: 0, taxIncluded: 1200, unconfirmed: false }),
      );
    });
  });
});

// WinUI 版 FarmFlow.Domain.Tests/CashDisplayAndNotificationTests.cs と Web 版のみの通知の期待値。部分入金の 2 件は移さない（ホームの入金待ちは精算の表と同じで部分入金の残りを含む。F-064）
describe("CashDisplayAndNotificationTests", () => {
  test("Notification_groups_needs_settlement_separately", async () => {
    await withRollback(async (db) => {
      const x = await seedOffsetParties(db, "2089");
      const unitId = await x.receivable("100");
      await postCash(USER, { unitId, side: "receivable", amount: 3000, entryDate: DATE, memo: "" }, db);
      await db.update(settlementUnits).set({ needsSettlement: true }).where(eq(settlementUnits.id, unitId));

      const { get } = await read(db);
      expect(get("unit-needs-settlement-receivable")).toMatchObject({ count: 1, title: "要精算の請求" });
    });
  });

  test("Notification_excludes_amount_unconfirmed_payable_from_unpaid_group", async () => {
    await withRollback(async (db) => {
      const w = await seedCategory(db, { pricingMode: "weight_settlement" });
      const s = await seedPartner(db);
      const p = await unconfirmedPurchase(db, w, s);
      await payableUnit(db, s, p.id);

      const { get } = await read(db);
      expect(get(`purchase-weight-${w.categoryId}`)).toMatchObject({ count: 1 });
      expect(get("board-payable")).toBeUndefined();
      expect(get("pending-payable")).toBeUndefined();
    });
  });

  test("Notification_unincluded_purchase_includes_inclusive_only", async () => {
    await withRollback(async (db) => {
      const k = await seedCategory(db);
      const s = await seedPartner(db);
      await savePurchase(
        USER,
        purchaseForm({
          categoryId: k.categoryId,
          partnerId: s,
          purchaseDate: DATE,
          lines: [lineForm({ specId: k.specId, quantity: "1", unitPrice: "800", unitPriceTaxMode: "inclusive" })],
        }),
        db,
      );
      expect((await read(db)).get("pending-payable")).toMatchObject({
        count: 1,
        amountLines: totalLines({ taxExcluded: 0, taxIncluded: 800, unconfirmed: false }),
      });
    });
  });

  test("Notification_unincluded_purchase_includes_negative_exclusive", async () => {
    await withRollback(async (db) => {
      const k = await seedCategory(db);
      const s = await seedPartner(db);
      await seedPurchase(db, k, { partnerId: s, date: DATE, quantity: "-1", unitPrice: "500" });
      expect((await read(db)).get("pending-payable")).toMatchObject({
        count: 1,
        amountLines: totalLines({ taxExcluded: -500, taxIncluded: 0, unconfirmed: false }),
      });
    });
  });

  test("Notification_unincluded_sale_uses_inclusive_display", async () => {
    await withRollback(async (db) => {
      const k = await seedCategory(db);
      const c = await seedPartner(db, { isSupplier: false, isCustomer: true });
      await sale(db, c, k.specId, { quantity: "1", unitPrice: "1200", mode: "inclusive" });
      expect((await read(db)).get("pending-receivable")).toMatchObject({
        count: 1,
        amountLines: totalLines({ taxExcluded: 0, taxIncluded: 1200, unconfirmed: false }),
      });
    });
  });
});

describe("Web 版のみ（NotificationCenterService）", () => {
  test("在庫カードの状態から在庫の通知を作り、数量は N0 で書く", async () => {
    await withRollback(async (db) => {
      const cat = await invCategory(db);
      const stock = async (after: string, o: { stockLow?: string; stockMax?: string } = {}) => {
        const item = await invItem(db, cat.id, o);
        const specId = await invSpec(db, item.id);
        await invAdjust(db, {
          specId,
          before: "0",
          after,
          occurredAt: "2089-06-01T00:00:00Z",
          createdAt: "2089-06-01T00:00:00Z",
        });
      };
      // 不足 1・少ない 2・多すぎる 3（取り違えると落ちるよう数をずらす）
      await stock("-0.4");
      for (const n of ["10.5", "1"]) await stock(n, { stockLow: "1234.5", stockMax: "9999" });
      for (const n of ["12000", "10000", "99999"]) await stock(n, { stockLow: "1234.5", stockMax: "9999" });

      const { items } = await read(db);
      expect(items.filter((i) => i.key.startsWith("stock-")).map((i) => [i.key, i.count])).toEqual([
        ["stock-negative", 1],
        ["stock-low", 2],
        ["stock-over", 3],
      ]);
      // 押した先（在庫を状態で絞った一覧）と同じ数
      for (const st of ["negative", "low", "over"] as const)
        expect((await listInventoryCards(HOME_FILTERS.stock(st), db)).length).toBe(
          items.find((i) => i.key === `stock-${st}`)!.count,
        );
    });
  });

  test("未充当の合計は /partners のカードと同じ（負の残高の取引先を含む和）、件数は残高が正の取引先の数", async () => {
    await withRollback(async (db) => {
      const plus = await seedPartner(db, { isSupplier: false, isCustomer: true });
      const minus = await seedPartner(db, { isSupplier: false, isCustomer: true });
      await seedCash(db, { side: "receivable", partnerId: plus, amount: 500, entryDate: DATE });
      // 未リンクの返金（負の入金）だけの取引先は未充当入金が −300
      await seedCash(db, { side: "receivable", partnerId: minus, amount: -300, entryDate: DATE });
      const summaries = await listPartnerSummaries({ partnerId: null, purchase: "all", sales: "all", q: "" }, db);
      expect(summaries.find((p) => p.partnerId === minus)?.depositBalance).toBe(-300);
      const totals = await sumPartnerSummaries(db);
      expect(totals.depositBalance).toBe(200);

      expect((await read(db)).get("unapplied-deposit")).toMatchObject({
        count: 1,
        amountLines: [formatYen(totals.depositBalance)],
      });
    });
  });

  test("未充当入金・出金は取引先ごとに通知にする", async () => {
    await withRollback(async (db) => {
      const b = await seedPartner(db, { isSupplier: false, isCustomer: true });
      const a = await seedPartner(db);
      await seedCash(db, { side: "receivable", partnerId: b, amount: 1234567, entryDate: DATE });
      await seedCash(db, { side: "payable", partnerId: a, amount: 500, entryDate: DATE });

      const { get } = await read(db);
      expect(get("unapplied-deposit")).toMatchObject({ count: 1, amountLines: [formatYen(1234567)] });
      expect(get("unapplied-prepaid")).toMatchObject({ count: 1, amountLines: [formatYen(500)] });
    });
  });
});
