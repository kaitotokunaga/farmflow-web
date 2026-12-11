// 責務: 販売の出荷の切替・請求に入っている販売の拒否・最小の一覧・詳細の読み出しを実 Postgres で確かめる（ロールバックで後片付け）
import { asc, eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { salesDocuments, salesDocumentVersions, settlementUnits } from "@/platform/db/schema";
import { CONFLICT_MESSAGE } from "@/platform/errors";
import { USER } from "@/testing/purchase-fixtures";
import { salesForm, salesLine, seedPurchaseLine, setupSales } from "@/testing/sales-fixtures";
import { withRollback } from "@/testing/with-rollback";

import { defaultSalesListFilter } from "../rules/sales-list";
import { SalesSnapshot } from "../rules/version-snapshot";
import { deleteSales } from "./delete-sales";
import { saveSales } from "./save-sales";
import { getSalesForm } from "./sales-forms";
import { listSalesDocuments } from "./sales-list";
import { setShippingStatus } from "./set-shipping";

async function saved(db: Parameters<Parameters<typeof withRollback>[0]>[0]) {
  const s = await setupSales(db);
  const p = await seedPurchaseLine(db, s, { gross: "1000" });
  const lines = [
    salesLine({
      categoryId: s.categoryId,
      specId: s.specId,
      allocations: [{ purchaseLineId: p.purchaseLineId, quantity: "500" }],
    }),
  ];
  const r = await saveSales(USER, salesForm({ customerId: s.customerId, lines }), db);
  return { s, p, r, lines };
}

const invoice = async (db: Parameters<Parameters<typeof withRollback>[0]>[0], id: string, customerId: string) => {
  const [u] = await db
    .insert(settlementUnits)
    .values({
      side: "receivable",
      unitNumber: "I-T-001",
      partnerId: customerId,
      name: "請求T",
      issueDate: "2090-01-31",
      transferDueDate: "2090-02-28",
    })
    .returning({ id: settlementUnits.id });
  await db.update(salesDocuments).set({ settlementUnitId: u.id }).where(eq(salesDocuments.id, id));
};

describe("setShippingStatus", () => {
  it("出荷を完了すると shipping_status = shipped・版が上がり、版の記録は updated。古い版は競合", () =>
    withRollback(async (db) => {
      const { r } = await saved(db);
      await expect(setShippingStatus(USER, { id: r.id, version: 2, status: "shipped" }, db)).rejects.toThrow(
        CONFLICT_MESSAGE,
      );
      expect(await setShippingStatus(USER, { id: r.id, version: 1, status: "shipped" }, db)).toEqual({ version: 2 });
      const [d] = await db.select().from(salesDocuments).where(eq(salesDocuments.id, r.id));
      expect(d).toMatchObject({ shippingStatus: "shipped", version: 2 });
      const vs = await db
        .select()
        .from(salesDocumentVersions)
        .where(eq(salesDocumentVersions.documentId, r.id))
        .orderBy(asc(salesDocumentVersions.version));
      expect(vs.map((v) => v.change)).toEqual(["created", "updated"]);
      expect(SalesSnapshot.parse(vs[1].snapshot).shippingStatus).toBe("shipped");
      await setShippingStatus(USER, { id: r.id, version: 2, status: "pending" }, db);
      expect((await db.select().from(salesDocuments).where(eq(salesDocuments.id, r.id)))[0].shippingStatus).toBe(
        "pending",
      );
    }));
});

describe("請求に入っている販売", () => {
  it("保存・取消・出荷の切替を拒み、何も変わらない", () =>
    withRollback(async (db) => {
      const { s, r, lines } = await saved(db);
      await invoice(db, r.id, s.customerId);
      const message = "請求 I-T-001 に入っているため、請求の画面ができるまで直せません。";
      await expect(
        saveSales(
          USER,
          salesForm({ customerId: s.customerId, id: r.id, version: 1, lines: lines.map((l) => ({ ...l })) }),
          db,
        ),
      ).rejects.toThrow(message);
      await expect(deleteSales(USER, { id: r.id, version: 1 }, db)).rejects.toThrow(message);
      await expect(setShippingStatus(USER, { id: r.id, version: 1, status: "shipped" }, db)).rejects.toThrow(message);
      expect((await db.select().from(salesDocuments).where(eq(salesDocuments.id, r.id)))[0]).toMatchObject({
        version: 1,
        voidedAt: null,
        shippingStatus: "pending",
      });
    }));
});

describe("listSalesDocuments", () => {
  it("月の範囲・新しい順・合計（外税/内税）・出荷と算入の状態。取り消しは出さない", () =>
    withRollback(async (db) => {
      const { s, p, r } = await saved(db);
      const alloc = (q: string) => [{ purchaseLineId: p.purchaseLineId, quantity: q }];
      const second = await saveSales(
        USER,
        salesForm({
          customerId: s.customerId,
          salesDate: "2090-01-25",
          lines: [
            salesLine({ categoryId: s.categoryId, specId: s.specId, quantity: "10", allocations: alloc("10") }),
            salesLine({
              categoryId: s.categoryId,
              specId: s.specId,
              quantity: "20",
              unitPriceTaxMode: "inclusive",
              allocations: alloc("20"),
            }),
          ],
        }),
        db,
      );
      // 別の月と取り消しは出ない
      await saveSales(
        USER,
        salesForm({
          customerId: s.customerId,
          salesDate: "2090-02-02",
          lines: [salesLine({ categoryId: s.categoryId, specId: s.specId, quantity: "1", allocations: alloc("1") })],
        }),
        db,
      );
      const gone = await saveSales(
        USER,
        salesForm({
          customerId: s.customerId,
          lines: [salesLine({ categoryId: s.categoryId, specId: s.specId, quantity: "1", allocations: alloc("1") })],
        }),
        db,
      );
      await deleteSales(USER, { id: gone.id, version: 1 }, db);
      await setShippingStatus(USER, { id: second.id, version: 1, status: "shipped" }, db);
      await invoice(db, r.id, s.customerId);

      const { rows, hasNext, summary } = await listSalesDocuments(defaultSalesListFilter("2090-01-15"), db);
      expect(summary).toMatchObject({ count: 2, taxExcluded: 51000, taxIncluded: 2000 });
      expect(hasNext).toBe(false);
      expect(rows.map((x) => [x.documentNumber, x.salesDate, x.totalLines, x.shippingStatus, x.invoiced])).toEqual([
        [second.documentNumber, "2090-01-25", ["外税 1,000 円", "内税 2,000 円"], "shipped", false],
        [r.documentNumber, "2090-01-20", ["外税 50,000 円"], "pending", true],
      ]);
      expect(rows[0].customerName).toBeTruthy();
    }));
});

describe("getSalesForm", () => {
  it("新規は選択肢と在庫、既存は伝票・明細・紐づけ先の情報（残りはこの販売を除く）。無ければ null", () =>
    withRollback(async (db) => {
      const { s, p, r } = await saved(db);
      const fresh = await getSalesForm(null, db);
      expect(fresh?.document).toBeNull();
      expect(fresh?.categories.map((c) => c.id)).toContain(s.categoryId);
      expect(fresh?.customers.map((c) => c.id)).toContain(s.customerId);
      expect(fresh?.suppliers.map((c) => c.id)).toContain(p.partnerId);
      expect(fresh?.specs.map((x) => x.id)).toContain(s.specId);
      expect(fresh?.receivableRoundingRules).toContainEqual({ effectiveFrom: "2090-01-01", method: "ceiling" });
      expect(fresh?.stock.find((x) => x.specId === s.specId && x.partnerId === p.partnerId)?.quantity).toBe("500");

      const form = await getSalesForm(r.id, db);
      expect(form?.document).toMatchObject({
        id: r.id,
        documentNumber: "S-209001-001",
        voided: false,
        settlementUnitNumber: null,
      });
      const [line] = form!.document!.lines;
      expect(line).toMatchObject({
        categoryId: s.categoryId,
        quantity: "500",
        unitPrice: "100",
        lineAmount: 50000,
        sourcePartnerId: null,
      });
      expect(line.allocations).toEqual([
        {
          purchaseLineId: p.purchaseLineId,
          quantity: "500",
          purchaseDocumentId: p.purchaseDocumentId,
          kind: "purchase",
          documentNumber: p.documentNumber,
          purchaseDate: "2090-01-10",
          partnerId: p.partnerId,
          partnerName: expect.any(String),
          grossQuantity: "1000",
          inboundQuantity: "1000",
          allocatedElsewhere: "0",
        },
      ]);
      expect(await getSalesForm(crypto.randomUUID(), db)).toBeNull();
    }));
});
