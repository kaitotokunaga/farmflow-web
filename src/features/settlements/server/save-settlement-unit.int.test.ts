// 責務: 請求／支払の保存・削除・交付の切替の結合テスト（設計 §6.3・§6.4・§6.7・§6.8）。日付は他のテストと重ならない 2093 年
import { and, asc, eq, inArray } from "drizzle-orm";
import { describe, expect, test } from "vitest";

import { Decimal } from "@/core/decimal";
import { AMOUNT_TOO_LARGE_MESSAGE } from "@/core/document-amounts";
import type { DateOnly } from "@/core/primitives";
import { deletePurchase, saveHarvest } from "@/features/purchases";
import type { Db } from "@/platform/db/client";
import {
  carryovers,
  cashAllocations,
  cashEntries,
  partners,
  salesDocuments,
  purchaseDocumentVersions,
  purchaseDocuments,
  roundingRules,
  settlementAdjustmentLines,
  settlementUnitVersions,
  settlementUnits,
} from "@/platform/db/schema";
import { CONFLICT_MESSAGE, NOT_FOUND_MESSAGE } from "@/platform/errors";
import { runInTransaction } from "@/platform/tx/run-in-transaction";
import {
  harvestForm,
  harvestLine,
  insertSale,
  seedCategory,
  seedHarvestCategory,
  seedPartner,
  USER,
} from "@/testing/purchase-fixtures";
import { seedPurchaseLine } from "@/testing/sales-fixtures";
import { seedAdjustmentCategory, seedCash, seedPurchase, settlementForm } from "@/testing/settlement-fixtures";
import { withRollback } from "@/testing/with-rollback";

import {
  CANNOT_UNINVOICE,
  partnerLockedMessage,
  payableWeightBlocked,
  RENUMBER_REQUIRED_MESSAGE,
  SELECTION_CHANGED_MESSAGE,
} from "../rules/settlement-input";
import { AutoCreateInput } from "../rules/auto-create";
import { settlementVersionSnapshot } from "../rules/version-snapshot";
import { autoCreateSettlementUnits } from "./auto-create-settlement-units";
import { readPartnerBalance } from "./cash-state";
import { closeSettlementUnit } from "./close-settlement-unit";
import { saveSettlementUnit } from "./save-settlement-unit";
import { setDeliveryStatus } from "./set-delivery-status";
import { getSettlementForm } from "./settlement-forms";
import { voidSettlementUnit } from "./void-settlement-unit";

const unitRow = async (db: Db, id: string) =>
  (await db.select().from(settlementUnits).where(eq(settlementUnits.id, id)))[0];
const versions = (db: Db, id: string) =>
  db
    .select()
    .from(settlementUnitVersions)
    .where(eq(settlementUnitVersions.unitId, id))
    .orderBy(asc(settlementUnitVersions.version));
const latest = async (db: Db, id: string) => settlementVersionSnapshot.parse((await versions(db, id)).at(-1)!.snapshot);
const purchaseRows = (db: Db, ids: string[]) =>
  db
    .select({
      id: purchaseDocuments.id,
      unitId: purchaseDocuments.settlementUnitId,
      version: purchaseDocuments.version,
    })
    .from(purchaseDocuments)
    .where(inArray(purchaseDocuments.id, ids))
    .orderBy(asc(purchaseDocuments.documentNumber));

/** 仕入先 1 つと、仕入 2 件（外税 1000・2000、標準 10%）。支払の端数処理は切り捨て */
async function setup(db: Db) {
  await db.insert(roundingRules).values({ target: "payable", method: "floor", effectiveFrom: "2093-01-01" });
  const c = await seedCategory(db);
  const partnerId = await seedPartner(db);
  const p1 = await seedPurchase(db, c, { partnerId, quantity: "10" });
  const p2 = await seedPurchase(db, c, { partnerId, quantity: "20" });
  return { c, partnerId, p1: p1.id, p2: p2.id };
}

describe("saveSettlementUnit", () => {
  test("作成: 番号・締めた金額・状態・版 1（created）、仕入に所属が付き、仕入の version と版は変わらない", async () => {
    await withRollback(async (db) => {
      const s = await setup(db);
      const r = await saveSettlementUnit(
        USER,
        settlementForm({ side: "payable", partnerId: s.partnerId, documentIds: [s.p1, s.p2] }),
        db,
      );
      expect(r).toMatchObject({ unitNumber: "PAY-209301-001", version: 1 });
      expect(await unitRow(db, r.id)).toMatchObject({
        documentsTotal: 3000,
        taxTotal: 300,
        clearingAmount: 3300,
        targetAmount: 3300,
        difference: 3300,
        cashProgress: "unpaid",
        transferDueDate: null,
      });
      const v = await versions(db, r.id);
      expect(v.map((x) => x.change)).toEqual(["created"]);
      const snap = settlementVersionSnapshot.parse(v[0].snapshot);
      expect(snap.amounts.clearingAmount).toBe(3300);
      expect(snap.documents).toHaveLength(2);
      expect(await purchaseRows(db, [s.p1, s.p2])).toEqual([
        { id: s.p1, unitId: r.id, version: 1 },
        { id: s.p2, unitId: r.id, version: 1 },
      ]);
      const pv = await db
        .select()
        .from(purchaseDocumentVersions)
        .where(inArray(purchaseDocumentVersions.documentId, [s.p1, s.p2]));
      expect(pv).toHaveLength(2);
    });
  });

  test("請求の作成: 販売で INV- の番号、振込期日が入る", async () => {
    await withRollback(async (db) => {
      const c = await seedCategory(db);
      const customerId = await seedPartner(db, { isSupplier: false, isCustomer: true });
      await insertSale(db, { documentNumber: "S-209301-T01", salesDate: "2093-01-05", customerId }, [
        { specId: c.specId, sourcePartnerId: null, quantity: "10" },
      ]);
      const [saleId] = (
        await db.query.salesDocuments.findMany({ where: (t, { eq }) => eq(t.documentNumber, "S-209301-T01") })
      ).map((d) => d.id);
      const r = await saveSettlementUnit(
        USER,
        settlementForm({
          side: "receivable",
          partnerId: customerId,
          documentIds: [saleId],
          transferDueDate: "2093-02-28",
        }),
        db,
      );
      expect(r.unitNumber).toBe("INV-209301-001");
      expect(await unitRow(db, r.id)).toMatchObject({ transferDueDate: "2093-02-28", documentsTotal: 1000 });
    });
  });

  test("対象取引の除外: 外した仕入の所属が外れ、金額が締め直され、版 2（updated）。仕入の version は変わらない", async () => {
    await withRollback(async (db) => {
      const s = await setup(db);
      const r = await saveSettlementUnit(
        USER,
        settlementForm({ side: "payable", partnerId: s.partnerId, documentIds: [s.p1, s.p2] }),
        db,
      );
      const r2 = await saveSettlementUnit(
        USER,
        settlementForm({ side: "payable", partnerId: s.partnerId, documentIds: [s.p1], id: r.id, version: 1 }),
        db,
      );
      expect(r2.version).toBe(2);
      expect(await purchaseRows(db, [s.p1, s.p2])).toEqual([
        { id: s.p1, unitId: r.id, version: 1 },
        { id: s.p2, unitId: null, version: 1 },
      ]);
      expect((await unitRow(db, r.id)).clearingAmount).toBe(1100);
      expect((await versions(db, r.id)).map((x) => x.change)).toEqual(["created", "updated"]);
    });
  });

  test("品目の無い保存済みの調整行（spec_id NULL）は名前・単位・保存済みの金額のまま保存できる（WinUI の SnapshotName）", async () => {
    await withRollback(async (db) => {
      const s = await setup(db);
      const adj = await seedAdjustmentCategory(db);
      const r = await saveSettlementUnit(
        USER,
        settlementForm({
          side: "payable",
          partnerId: s.partnerId,
          adjustments: [{ specId: adj.specId, quantity: "1.5", unitPrice: "-300" }],
        }),
        db,
      );
      // 旧データの形にする: 品目なし・金額は今の端数処理と違う値
      await db
        .update(settlementAdjustmentLines)
        .set({ specId: null, amount: 449 })
        .where(eq(settlementAdjustmentLines.unitId, r.id));
      const [before] = await db
        .select()
        .from(settlementAdjustmentLines)
        .where(eq(settlementAdjustmentLines.unitId, r.id));
      await saveSettlementUnit(
        USER,
        settlementForm({
          side: "payable",
          partnerId: s.partnerId,
          id: r.id,
          version: r.version,
          memo: "直した",
          adjustments: [{ id: before.id, specId: null, quantity: "1.5", unitPrice: "-300" }],
        }),
        db,
      );
      const [after] = await db
        .select()
        .from(settlementAdjustmentLines)
        .where(eq(settlementAdjustmentLines.unitId, r.id));
      expect(after).toMatchObject({
        specId: null,
        name: before.name,
        unitName: before.unitName,
        measureUnitId: before.measureUnitId,
        sign: "subtract",
        amount: 449,
      });
      expect((await unitRow(db, r.id)).adjustmentsTotal).toBe(-449);
      // 品目の無い新しい行は入力の検証で止まる
      expect(() =>
        settlementForm({
          side: "payable",
          partnerId: s.partnerId,
          adjustments: [{ specId: null, quantity: "1", unitPrice: "1" }],
        }),
      ).toThrow("調整明細の品目を選んでください。");
    });
  });

  test("調整行: 1.5 × -300 は減算の 450 で、調整額合計は -450。名称は品目名", async () => {
    await withRollback(async (db) => {
      const s = await setup(db);
      const adj = await seedAdjustmentCategory(db);
      const r = await saveSettlementUnit(
        USER,
        settlementForm({
          side: "payable",
          partnerId: s.partnerId,
          documentIds: [s.p1],
          adjustments: [{ specId: adj.specId, quantity: "1.5", unitPrice: "-300" }],
        }),
        db,
      );
      expect((await unitRow(db, r.id)).adjustmentsTotal).toBe(-450);
      const [line] = await db
        .select()
        .from(settlementAdjustmentLines)
        .where(eq(settlementAdjustmentLines.unitId, r.id));
      const spec = await db.query.specs.findFirst({ where: (t, { eq }) => eq(t.id, adj.specId) });
      const item = await db.query.items.findFirst({ where: (t, { eq }) => eq(t.id, spec!.itemId) });
      expect(line).toMatchObject({ lineNo: 1, sign: "subtract", amount: 450, specId: adj.specId });
      expect(Decimal.parse(line.quantity).eq(Decimal.parse("1.5"))).toBe(true);
      expect(Decimal.parse(line.unitPrice).eq(Decimal.parse("-300"))).toBe(true);
      expect(line.name).toBe(item!.name);
      expect(line.unitId).toBe(r.id);
    });
  });

  test("調整行の金額が円の範囲を越えると（行の金額でも締めた合計でも）「金額が大きすぎます」で止め、何も書かない", async () => {
    await withRollback(async (db) => {
      const s = await setup(db);
      const adj = await seedAdjustmentCategory(db);
      // 行の金額が越える／行は収まるが税込の合計（2,200,000,000）が越える
      for (const [quantity, unitPrice] of [
        ["99999999999999", "100"],
        ["1", "2000000000"],
      ]) {
        await expect(
          saveSettlementUnit(
            USER,
            settlementForm({
              side: "payable",
              partnerId: s.partnerId,
              documentIds: [s.p1],
              adjustments: [{ specId: adj.specId, quantity, unitPrice }],
            }),
            db,
          ),
        ).rejects.toMatchObject({ code: "invalid_input", message: AMOUNT_TOO_LARGE_MESSAGE });
      }
      expect(await db.select().from(settlementUnits).where(eq(settlementUnits.partnerId, s.partnerId))).toEqual([]);
      expect((await purchaseRows(db, [s.p1]))[0].unitId).toBeNull();
    });
  });

  test("調整行の金額: 保存済みの行で規格・数量・単価を変えていなければ、発行日を端数処理の切替の後にしても保存済みの金額のまま。新しい行・変えた行は新しい端数処理", async () => {
    await withRollback(async (db) => {
      const s = await setup(db);
      await db.insert(roundingRules).values({ target: "payable", method: "ceiling", effectiveFrom: "2093-01-20" });
      const adj = await seedAdjustmentCategory(db);
      const adj2 = await seedAdjustmentCategory(db);
      const r = await saveSettlementUnit(
        USER,
        settlementForm({
          side: "payable",
          partnerId: s.partnerId,
          issueDate: "2093-01-10",
          adjustments: [
            { specId: adj.specId, quantity: "1.5", unitPrice: "101" },
            { specId: adj.specId, quantity: "1.5", unitPrice: "103" },
            { specId: adj.specId, quantity: "1.5", unitPrice: "107" },
            { specId: adj.specId, quantity: "1.5", unitPrice: "109" },
          ],
        }),
        db,
      );
      const rows = () =>
        db
          .select({ id: settlementAdjustmentLines.id, amount: settlementAdjustmentLines.amount })
          .from(settlementAdjustmentLines)
          .where(eq(settlementAdjustmentLines.unitId, r.id))
          .orderBy(asc(settlementAdjustmentLines.lineNo));
      const saved = await rows();
      // 切り捨て: 151.5 → 151、154.5 → 154、160.5 → 160、163.5 → 163
      expect(saved.map((l) => l.amount)).toEqual([151, 154, 160, 163]);
      const [a, b, c] = saved.map((l) => l.id);
      await saveSettlementUnit(
        USER,
        settlementForm({
          side: "payable",
          partnerId: s.partnerId,
          issueDate: "2093-01-25",
          id: r.id,
          version: 1,
          adjustments: [
            { id: a, specId: adj.specId, quantity: "1.5", unitPrice: "101" },
            { id: b, specId: adj.specId, quantity: "1.5", unitPrice: "105" },
            { id: c, specId: adj2.specId, quantity: "1.5", unitPrice: "107" },
            // 4 行目を消して、同じ数量・単価の新しい行を足した
            { specId: adj.specId, quantity: "1.5", unitPrice: "109" },
            { specId: adj.specId, quantity: "0.5", unitPrice: "103" },
          ],
        }),
        db,
      );
      // 変えていない行は 151 のまま。単価を変えた行（157.5 → 158）・規格だけ替えた行（160.5 → 161）・
      // 足し直した行（163.5 → 164）・新しい行（51.5 → 52）は切り上げ
      expect((await rows()).map((l) => l.amount)).toEqual([151, 158, 161, 164, 52]);
      expect((await unitRow(db, r.id)).adjustmentsTotal).toBe(151 + 158 + 161 + 164 + 52);

      // 別の請求／支払の行 id は見つからない
      const other = await saveSettlementUnit(USER, settlementForm({ side: "payable", partnerId: s.partnerId }), db);
      await expect(
        saveSettlementUnit(
          USER,
          settlementForm({
            side: "payable",
            partnerId: s.partnerId,
            id: other.id,
            version: 1,
            adjustments: [{ id: a, specId: adj.specId, quantity: "1.5", unitPrice: "101" }],
          }),
          db,
        ),
      ).rejects.toThrow(NOT_FOUND_MESSAGE);
    });
  });

  test("番号の付け直し: 月を変えると確認が要り、確認すれば新しい月の番号。同じ月の中では番号はそのまま", async () => {
    await withRollback(async (db) => {
      const s = await setup(db);
      const r = await saveSettlementUnit(
        USER,
        settlementForm({ side: "payable", partnerId: s.partnerId, documentIds: [s.p1] }),
        db,
      );
      const edit = (o: { issueDate: string; version: number; renumberConfirmed?: boolean }) =>
        saveSettlementUnit(
          USER,
          settlementForm({ side: "payable", partnerId: s.partnerId, documentIds: [s.p1], id: r.id, ...o }),
          db,
        );
      await expect(edit({ issueDate: "2093-02-01", version: 1 })).rejects.toThrow(RENUMBER_REQUIRED_MESSAGE);
      expect(await unitRow(db, r.id)).toMatchObject({ unitNumber: "PAY-209301-001", version: 1 });
      const same = await edit({ issueDate: "2093-01-15", version: 1 });
      expect(same.unitNumber).toBe("PAY-209301-001");
      const moved = await edit({ issueDate: "2093-02-01", version: 2, renumberConfirmed: true });
      expect(moved.unitNumber).toBe("PAY-209302-001");
      // 前の月へ戻すのも付け直し（確認が要り、その月の次の連番）
      await expect(edit({ issueDate: "2093-01-20", version: 3 })).rejects.toThrow(RENUMBER_REQUIRED_MESSAGE);
      const back = await edit({ issueDate: "2093-01-20", version: 3, renumberConfirmed: true });
      expect(back.unitNumber).toBe("PAY-209301-002");
    });
  });

  test("交付済の請求: メモを変えると再交付必要、内部メモだけなら交付済のまま", async () => {
    await withRollback(async (db) => {
      const customerId = await seedPartner(db, { isSupplier: false, isCustomer: true });
      const form = (o: { memo?: string; internalMemo?: string; version?: number }) =>
        settlementForm({ side: "receivable", partnerId: customerId, ...o });
      const r = await saveSettlementUnit(USER, form({}), db);
      await setDeliveryStatus(USER, { id: r.id, version: 1, to: "delivered" }, db);
      const internal = await saveSettlementUnit(USER, { ...form({ internalMemo: "社内" }), id: r.id, version: 2 }, db);
      expect((await unitRow(db, r.id)).deliveryStatus).toBe("delivered");
      await saveSettlementUnit(
        USER,
        { ...form({ internalMemo: "社内", memo: "宛名" }), id: r.id, version: internal.version },
        db,
      );
      expect((await unitRow(db, r.id)).deliveryStatus).toBe("needs_redelivery");
    });
  });

  test("版の食い違い: 古い版での保存と、伝票からの締め直しの後に締め直す前の版での保存は競合", async () => {
    await withRollback(async (db) => {
      const s = await setup(db);
      const form = (version: number | null, id: string | null = null) =>
        settlementForm({ side: "payable", partnerId: s.partnerId, documentIds: [s.p1], id, version });
      const r = await saveSettlementUnit(USER, form(null), db);
      await saveSettlementUnit(USER, form(1, r.id), db);
      await expect(saveSettlementUnit(USER, form(1, r.id), db)).rejects.toThrow(CONFLICT_MESSAGE);
      const { version } = await runInTransaction(db, USER, (tx) => closeSettlementUnit(tx, r.id, "reclosed"));
      expect(version).toBe(3);
      await expect(saveSettlementUnit(USER, form(2, r.id), db)).rejects.toThrow(CONFLICT_MESSAGE);
    });
  });

  test("交付の切替は今の端数処理で締め直す: 世代を足した後に交付済にすると税と金額の列・版は新しい世代の値で、交付済のまま", async () => {
    await withRollback(async (db) => {
      const s = await setup(db);
      // 7 × 143 = 1001 → 税 100.1（切り捨て 100・切り上げ 101）
      const p = await seedPurchase(db, s.c, { partnerId: s.partnerId, quantity: "7", unitPrice: "143" });
      const r = await saveSettlementUnit(
        USER,
        settlementForm({ side: "payable", partnerId: s.partnerId, documentIds: [p.id] }),
        db,
      );
      await db.insert(roundingRules).values({ target: "payable", method: "ceiling", effectiveFrom: "2093-01-15" });
      const before = await latest(db, r.id);
      expect(before.taxBuckets[0].taxAmount).toBe(100);
      const t = await setDeliveryStatus(USER, { id: r.id, version: 1, to: "delivered" }, db);
      expect(t.version).toBe(2);
      expect(await unitRow(db, r.id)).toMatchObject({
        taxTotal: 101,
        clearingAmount: 1102,
        deliveryStatus: "delivered",
      });
      const after = await latest(db, r.id);
      expect(after.taxBuckets[0].taxAmount).toBe(101);
      expect(after.amounts.taxTotal).toBe(101);
      expect(after.header).toEqual({ ...before.header, deliveryStatus: "delivered" });
      expect((await versions(db, r.id)).map((v) => v.change)).toEqual(["created", "updated"]);
    });
  });

  test("交付済の支払: 端数処理の世代を足した後に中身を変えずに保存すると、金額は新しい世代で交付済のまま", async () => {
    await withRollback(async (db) => {
      const s = await setup(db);
      const p = await seedPurchase(db, s.c, { partnerId: s.partnerId, quantity: "7", unitPrice: "143" });
      const form = (version: number | null, id: string | null = null) =>
        settlementForm({ side: "payable", partnerId: s.partnerId, documentIds: [p.id], id, version });
      const r = await saveSettlementUnit(USER, form(null), db);
      await setDeliveryStatus(USER, { id: r.id, version: 1, to: "delivered" }, db);
      await db.insert(roundingRules).values({ target: "payable", method: "ceiling", effectiveFrom: "2093-01-15" });
      await saveSettlementUnit(USER, form(2, r.id), db);
      expect(await unitRow(db, r.id)).toMatchObject({ taxTotal: 101, deliveryStatus: "delivered" });
    });
  });

  test("入れられない伝票は、選び直しの文言で拒み、所属も請求／支払も変えない", async () => {
    await withRollback(async (db) => {
      const s = await setup(db);
      const customerId = await seedPartner(db, { isSupplier: false, isCustomer: true });
      await insertSale(db, { documentNumber: "S-209301-T02", salesDate: "2093-01-05", customerId }, [
        { specId: s.c.specId, sourcePartnerId: null, quantity: "1" },
      ]);
      const sale = (await db.query.salesDocuments.findFirst({
        where: (t, { eq }) => eq(t.documentNumber, "S-209301-T02"),
      }))!;
      const hc = await seedHarvestCategory(db);
      const harvest = await saveHarvest(
        USER,
        harvestForm({ purchaseDate: "2093-01-11", lines: [harvestLine({ specId: hc.specId })] }),
        db,
      );
      const voided = await seedPurchase(db, s.c, { partnerId: s.partnerId });
      await deletePurchase(USER, { id: voided.id, version: 1 }, db);
      const otherPartner = await seedPartner(db);
      const other = await seedPurchase(db, s.c, { partnerId: otherPartner });
      const taken = await saveSettlementUnit(
        USER,
        settlementForm({ side: "payable", partnerId: s.partnerId, documentIds: [s.p2] }),
        db,
      );
      const r = await saveSettlementUnit(
        USER,
        settlementForm({ side: "payable", partnerId: s.partnerId, documentIds: [s.p1] }),
        db,
      );

      const cases: [string, "payable" | "receivable", string][] = [
        ["支払に販売", "payable", sale.id],
        ["収穫", "payable", harvest.id],
        ["取り消した仕入", "payable", voided.id],
        ["別の取引先の仕入", "payable", other.id],
        ["別の支払に入った仕入", "payable", s.p2],
      ];
      for (const [, side, docId] of cases) {
        await expect(
          saveSettlementUnit(
            USER,
            settlementForm({ side, partnerId: s.partnerId, documentIds: [s.p1, docId], id: r.id, version: 1 }),
            db,
          ),
        ).rejects.toThrow(SELECTION_CHANGED_MESSAGE);
      }
      // 請求に仕入
      await expect(
        saveSettlementUnit(
          USER,
          settlementForm({ side: "receivable", partnerId: customerId, documentIds: [s.p1] }),
          db,
        ),
      ).rejects.toThrow(SELECTION_CHANGED_MESSAGE);
      // 新規の支払に別の取引先の仕入
      await expect(
        saveSettlementUnit(
          USER,
          settlementForm({ side: "payable", partnerId: s.partnerId, documentIds: [other.id] }),
          db,
        ),
      ).rejects.toThrow(SELECTION_CHANGED_MESSAGE);

      expect(await unitRow(db, r.id)).toMatchObject({ version: 1, clearingAmount: 1100 });
      expect(await purchaseRows(db, [s.p1, s.p2, voided.id, other.id])).toEqual([
        { id: s.p1, unitId: r.id, version: 1 },
        { id: s.p2, unitId: taken.id, version: 1 },
        { id: voided.id, unitId: null, version: 2 },
        { id: other.id, unitId: null, version: 1 },
      ]);
      expect((await db.select().from(settlementUnits).where(eq(settlementUnits.partnerId, customerId))).length).toBe(0);
    });
  });

  test("明細の仕入先だけが一致する仕入は入る", async () => {
    await withRollback(async (db) => {
      const s = await setup(db);
      const lineOnly = await seedPurchase(db, s.c, { partnerId: s.partnerId });
      // 伝票の仕入先だけを別にする（明細の仕入先は s.partnerId のまま）
      const otherPartner = await seedPartner(db);
      await db.update(purchaseDocuments).set({ partnerId: otherPartner }).where(eq(purchaseDocuments.id, lineOnly.id));
      const r = await saveSettlementUnit(
        USER,
        settlementForm({ side: "payable", partnerId: s.partnerId, documentIds: [lineOnly.id] }),
        db,
      );
      expect((await purchaseRows(db, [lineOnly.id]))[0].unitId).toBe(r.id);
    });
  });

  test("取引先を変える保存は、残す伝票の取引先も確かめる（F-055）。前の取引先の伝票を外せば通る", async () => {
    await withRollback(async (db) => {
      const s = await setup(db);
      const otherPartner = await seedPartner(db);
      const other = await seedPurchase(db, s.c, { partnerId: otherPartner });
      const r = await saveSettlementUnit(
        USER,
        settlementForm({ side: "payable", partnerId: s.partnerId, documentIds: [s.p1] }),
        db,
      );
      const edit = (documentIds: string[]) =>
        saveSettlementUnit(
          USER,
          settlementForm({ side: "payable", partnerId: otherPartner, documentIds, id: r.id, version: 1 }),
          db,
        );
      await expect(edit([s.p1, other.id])).rejects.toThrow(SELECTION_CHANGED_MESSAGE);
      expect(await purchaseRows(db, [s.p1, other.id])).toEqual([
        { id: s.p1, unitId: r.id, version: 1 },
        { id: other.id, unitId: null, version: 1 },
      ]);
      await edit([other.id]);
      expect(await purchaseRows(db, [s.p1, other.id])).toEqual([
        { id: s.p1, unitId: null, version: 1 },
        { id: other.id, unitId: r.id, version: 1 },
      ]);
    });
  });

  test("取引先を変えない保存は役割を見ない（WinUI と同じ。設計 §4.1・§10 の 12）。変えるときは今の条件", async () => {
    await withRollback(async (db) => {
      const c = await seedCategory(db);
      // 得意先の旗を外しても partners_role_check を満たすよう仕入先の旗も持たせる
      const C = await seedPartner(db, { isCustomer: true, isSupplier: true });
      const D = await seedPartner(db, { isCustomer: false, isSupplier: true });
      await insertSale(db, { documentNumber: "S-209302-T01", salesDate: "2093-02-05", customerId: C }, [
        { specId: c.specId, sourcePartnerId: null, quantity: "10" },
      ]);
      const [sale] = await db.query.salesDocuments.findMany({
        where: (t, { eq }) => eq(t.documentNumber, "S-209302-T01"),
      });
      const today = "2093-02-15" as DateOnly;
      await autoCreateSettlementUnits(
        USER,
        AutoCreateInput.parse({
          side: "receivable",
          from: "2093-02-01",
          to: "2093-02-28",
          selections: [{ partnerId: C, categoryIds: [c.categoryId] }],
        }),
        today,
        db,
      );
      const [u] = await db.select().from(settlementUnits).where(eq(settlementUnits.partnerId, C));
      await db.update(partners).set({ isCustomer: false }).where(eq(partners.id, C));

      const form = await getSettlementForm("receivable", u.id, db);
      expect(form!.partners[0]).toEqual({ id: C, name: expect.any(String) });
      const edit = (partnerId: string, version: number) =>
        saveSettlementUnit(
          USER,
          settlementForm({
            side: "receivable",
            id: u.id,
            version,
            partnerId,
            name: "名称を変えた",
            issueDate: today,
            documentIds: [sale.id],
          }),
          db,
        );
      const r = await edit(C, 1);
      expect((await unitRow(db, u.id)).name).toBe("名称を変えた");
      await expect(edit(D, r.version)).rejects.toThrow(NOT_FOUND_MESSAGE);
    });
  });

  test("繰越のある支払は保存でき（対象額に繰越が入る）、削除も通る", async () => {
    await withRollback(async (db) => {
      const s = await setup(db);
      const r = await saveSettlementUnit(
        USER,
        settlementForm({ side: "payable", partnerId: s.partnerId, documentIds: [s.p1] }),
        db,
      );
      const other = await saveSettlementUnit(USER, settlementForm({ side: "payable", partnerId: s.partnerId }), db);
      await db.insert(carryovers).values({
        partnerId: s.partnerId,
        side: "payable",
        fromUnitId: other.id,
        toUnitId: r.id,
        amount: 100,
        carryoverDate: "2093-02-01",
      });
      const before = await unitRow(db, r.id);
      await saveSettlementUnit(
        USER,
        settlementForm({ side: "payable", partnerId: s.partnerId, documentIds: [s.p1], id: r.id, version: 1 }),
        db,
      );
      expect(await unitRow(db, r.id)).toMatchObject({
        version: 2,
        carryoverAmount: 100,
        targetAmount: before.clearingAmount + 100,
      });
      await voidSettlementUnit(USER, { id: r.id, version: 2 }, db);
      expect((await unitRow(db, r.id)).voidedAt).not.toBeNull();
    });
  });

  test("削除: voided_at と版（voided）、仕入の所属が外れる。古い版は競合、削除した支払は詳細で null", async () => {
    await withRollback(async (db) => {
      const s = await setup(db);
      const r = await saveSettlementUnit(
        USER,
        settlementForm({ side: "payable", partnerId: s.partnerId, documentIds: [s.p1, s.p2] }),
        db,
      );
      await saveSettlementUnit(
        USER,
        settlementForm({ side: "payable", partnerId: s.partnerId, documentIds: [s.p1, s.p2], id: r.id, version: 1 }),
        db,
      );
      await expect(voidSettlementUnit(USER, { id: r.id, version: 1 }, db)).rejects.toThrow(CONFLICT_MESSAGE);
      const before = await latest(db, r.id);
      await voidSettlementUnit(USER, { id: r.id, version: 2 }, db);
      expect((await unitRow(db, r.id)).voidedAt).not.toBeNull();
      const v = await versions(db, r.id);
      expect(v.map((x) => x.change)).toEqual(["created", "updated", "voided"]);
      expect(settlementVersionSnapshot.parse(v[2].snapshot).amounts).toEqual(before.amounts);
      expect(await purchaseRows(db, [s.p1, s.p2])).toEqual([
        { id: s.p1, unitId: null, version: 1 },
        { id: s.p2, unitId: null, version: 1 },
      ]);
      expect(await getSettlementForm("payable", r.id, db)).toBeNull();
    });
  });

  test("交付の切替: 版が 1 上がり版（updated）。未確定の支払は交付済にできず、再交付必要から未交付には戻せない", async () => {
    await withRollback(async (db) => {
      const s = await setup(db);
      const r = await saveSettlementUnit(
        USER,
        settlementForm({ side: "payable", partnerId: s.partnerId, documentIds: [s.p1] }),
        db,
      );
      const t = await setDeliveryStatus(USER, { id: r.id, version: 1, to: "delivered" }, db);
      expect(t.version).toBe(2);
      const v = await versions(db, r.id);
      expect(v.map((x) => x.change)).toEqual(["created", "updated"]);
      expect(settlementVersionSnapshot.parse(v[1].snapshot).header.deliveryStatus).toBe("delivered");

      // 伝票からの締め直しで再交付必要 → 未交付には戻せない
      await runInTransaction(db, USER, (tx) => closeSettlementUnit(tx, r.id, "reclosed"));
      expect((await unitRow(db, r.id)).deliveryStatus).toBe("needs_redelivery");
      await expect(setDeliveryStatus(USER, { id: r.id, version: 3, to: "undelivered" }, db)).rejects.toThrow(
        CANNOT_UNINVOICE.fact,
      );

      const weight = await seedCategory(db, { pricingMode: "weight_settlement" });
      const unconfirmed = await seedPurchaseLine(db, weight, {
        gross: "100",
        date: "2093-01-12",
        partnerId: s.partnerId,
      });
      const u = await saveSettlementUnit(
        USER,
        settlementForm({ side: "payable", partnerId: s.partnerId, documentIds: [unconfirmed.purchaseDocumentId] }),
        db,
      );
      await expect(setDeliveryStatus(USER, { id: u.id, version: 1, to: "delivered" }, db)).rejects.toThrow(
        payableWeightBlocked("交付").fact,
      );
      expect((await unitRow(db, u.id)).deliveryStatus).toBe("undelivered");
    });
  });
});

describe("入出金のある請求の保存と削除（設計 §4.4）。日付は 2098 年", () => {
  /** 得意先 1 つと、内税 5,000 の販売の請求 1 件 */
  async function invoice(db: Db) {
    await db.insert(roundingRules).values({ target: "receivable", method: "floor", effectiveFrom: "2098-01-01" });
    const c = await seedCategory(db);
    const customerId = await seedPartner(db, { isSupplier: false, isCustomer: true });
    const documentNumber = `S-209801-${crypto.randomUUID().slice(0, 8)}`;
    await insertSale(db, { documentNumber, salesDate: "2098-01-05", customerId }, [
      { specId: c.specId, sourcePartnerId: null, quantity: "50", unitPriceTaxMode: "inclusive" },
    ]);
    const [sale] = await db
      .select({ id: salesDocuments.id })
      .from(salesDocuments)
      .where(eq(salesDocuments.documentNumber, documentNumber));
    const form = (o: Partial<Parameters<typeof settlementForm>[0]> = {}) =>
      settlementForm({
        side: "receivable",
        partnerId: customerId,
        documentIds: [sale.id],
        issueDate: "2098-01-31",
        ...o,
      });
    const r = await saveSettlementUnit(USER, form(), db);
    expect(r.overpay).toBeNull();
    expect((await unitRow(db, r.id)).targetAmount).toBe(5000);
    const pay = (amount: number) =>
      seedCash(db, { side: "receivable", partnerId: customerId, amount, entryDate: "2098-02-01", unitId: r.id });
    return { customerId, id: r.id, form, pay };
  }
  const liveAllocations = (db: Db, unitId: string) =>
    db
      .select()
      .from(cashAllocations)
      .where(and(eq(cashAllocations.settlementUnitId, unitId), eq(cashAllocations.cancelled, false)));

  test("入金のある請求の名称を変えて保存できる（超過なし）", async () => {
    await withRollback(async (db) => {
      const x = await invoice(db);
      await x.pay(3000);
      const r = await saveSettlementUnit(USER, x.form({ id: x.id, version: 1, name: "変えた" }), db);
      expect(r.overpay).toBeNull();
      expect(await unitRow(db, x.id)).toMatchObject({ name: "変えた", allocatedTotal: 3000, difference: 2000 });
    });
  });

  test("調整行で対象額を下げると、外した額を返す", async () => {
    await withRollback(async (db) => {
      const x = await invoice(db);
      const adj = await seedAdjustmentCategory(db);
      await x.pay(5000);
      const r = await saveSettlementUnit(
        USER,
        x.form({
          id: x.id,
          version: 1,
          adjustments: [{ specId: adj.specId, quantity: "-10", unitPrice: "100", unitPriceTaxMode: "inclusive" }],
        }),
        db,
      );
      expect(r.overpay).toEqual({ side: "receivable", partnerId: x.customerId, amount: 1000, balance: 1000 });
      expect(await unitRow(db, x.id)).toMatchObject({ targetAmount: 4000, allocatedTotal: 4000, difference: 0 });
    });
  });

  test("有効な充当がある請求は取引先を変えられない。充当が全部取り消し済みなら変えられる", async () => {
    await withRollback(async (db) => {
      const x = await invoice(db);
      const other = await seedPartner(db, { isSupplier: false, isCustomer: true });
      const { allocationId } = await x.pay(3000);
      await expect(
        saveSettlementUnit(USER, x.form({ id: x.id, version: 1, partnerId: other, documentIds: [] }), db),
      ).rejects.toThrow(partnerLockedMessage("receivable"));
      expect((await unitRow(db, x.id)).partnerId).toBe(x.customerId);
      expect((await liveAllocations(db, x.id)).map((a) => a.id)).toEqual([allocationId]);

      await db.update(cashAllocations).set({ cancelled: true }).where(eq(cashAllocations.id, allocationId!));
      await saveSettlementUnit(USER, x.form({ id: x.id, version: 1, partnerId: other, documentIds: [] }), db);
      expect((await unitRow(db, x.id)).partnerId).toBe(other);
    });
  });

  test("S7: 削除で充当は取り消され、入金の行は残って未充当になる。入出金の無い削除は知らせなし", async () => {
    await withRollback(async (db) => {
      const x = await invoice(db);
      const { entryId } = await x.pay(3000);
      expect(await voidSettlementUnit(USER, { id: x.id, version: 1 }, db)).toEqual({
        overpay: { side: "receivable", partnerId: x.customerId, amount: 3000, balance: 3000 },
      });
      expect(await liveAllocations(db, x.id)).toEqual([]);
      expect(await db.select().from(cashEntries).where(eq(cashEntries.id, entryId))).toEqual([
        expect.objectContaining({ amount: 3000, cancelled: false }),
      ]);
      expect(await readPartnerBalance(db, x.customerId, "receivable")).toBe(3000);

      const empty = await saveSettlementUnit(USER, x.form({ documentIds: [] }), db);
      expect(await voidSettlementUnit(USER, { id: empty.id, version: 1 }, db)).toEqual({ overpay: null });
    });
  });
});
