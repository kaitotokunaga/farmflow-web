// 責務: 請求／支払の詳細の読み取り（候補・詳細のデータ・要精算の確認）と入出金の内容の結合テスト（設計 §6.3・§4.9）。日付は 2093 年（入出金の内容は 2098 年）
import { and, eq, lt } from "drizzle-orm";
import { describe, expect, test } from "vitest";

import { deletePurchase, saveHarvest } from "@/features/purchases";
import {
  cashAllocations,
  cashEntries,
  items,
  offsetGenerations,
  offsets,
  partners,
  purchaseDocuments,
  roundingRules,
  salesDocuments,
  settlementUnits,
} from "@/platform/db/schema";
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
import {
  seedAdjustmentCategory,
  seedCarryover,
  seedCash,
  seedInvoices,
  seedOffset,
  seedOffsetParties,
  seedPurchase,
  seenOf,
  settlementForm,
} from "@/testing/settlement-fixtures";
import { CANCEL_MARK } from "@/platform/tx/cancel-mark";
import { withRollback } from "@/testing/with-rollback";

import { CancelCashEntryInput, PostCashInput, RefundPartnerBalanceInput } from "../rules/cash";
import { cancelCashEntry } from "./cancel-cash-entry";
import { postCash } from "./post-cash";
import { refundPartnerBalance } from "./refund-partner-balance";
import { saveSettlementUnit } from "./save-settlement-unit";
import { setDeliveryStatus } from "./set-delivery-status";
import {
  getCashEntryDetail,
  getSettlementForm,
  listSettlementCandidates,
  readOffsetGuard,
  readStatusResetWarning,
} from "./settlement-forms";
import { voidSettlementUnit } from "./void-settlement-unit";

describe("listSettlementCandidates", () => {
  test("支払: 未所属かこの支払の仕入だけ、取り消しと収穫と別の支払の仕入は出ない、日付の降順", async () => {
    await withRollback(async (db) => {
      const c = await seedCategory(db);
      const partnerId = await seedPartner(db);
      const older = await seedPurchase(db, c, { partnerId, date: "2093-01-05" });
      const newer = await seedPurchase(db, c, { partnerId, date: "2093-01-20" });
      // 明細の仕入先だけが一致する仕入（伝票の仕入先は別）も候補
      const lineOnly = await seedPurchase(db, c, { partnerId, date: "2093-01-25" });
      await db
        .update(purchaseDocuments)
        .set({ partnerId: await seedPartner(db) })
        .where(eq(purchaseDocuments.id, lineOnly.id));
      const mine = await seedPurchase(db, c, { partnerId, date: "2093-01-10" });
      const elsewhere = await seedPurchase(db, c, { partnerId, date: "2093-01-11" });
      const voided = await seedPurchase(db, c, { partnerId, date: "2093-01-12" });
      await deletePurchase(USER, { id: voided.id, version: 1 }, db);
      const hc = await seedHarvestCategory(db);
      await saveHarvest(
        USER,
        harvestForm({ purchaseDate: "2093-01-13", lines: [harvestLine({ specId: hc.specId })] }),
        db,
      );
      await saveSettlementUnit(USER, settlementForm({ side: "payable", partnerId, documentIds: [elsewhere.id] }), db);
      const unit = await saveSettlementUnit(
        USER,
        settlementForm({ side: "payable", partnerId, documentIds: [mine.id] }),
        db,
      );

      const ids = async (unitId: string | null) =>
        (await listSettlementCandidates({ side: "payable", partnerId, unitId }, db)).map((d) => d.id);
      expect(await ids(unit.id)).toEqual([lineOnly.id, newer.id, mine.id, older.id]);
      expect(await ids(null)).toEqual([lineOnly.id, newer.id, older.id]);
    });
  });

  test("請求: 得意先の販売だけ（取り消しは出ない）", async () => {
    await withRollback(async (db) => {
      const c = await seedCategory(db);
      const customerId = await seedPartner(db, { isSupplier: false, isCustomer: true });
      const otherCustomer = await seedPartner(db, { isSupplier: false, isCustomer: true });
      const sale = (documentNumber: string, customer: string, voided = false) =>
        insertSale(db, { documentNumber, salesDate: "2093-01-05", customerId: customer, voided }, [
          { specId: c.specId, sourcePartnerId: null, quantity: "1" },
        ]);
      await sale("S-209301-T11", customerId);
      await sale("S-209301-T12", customerId, true);
      await sale("S-209301-T13", otherCustomer);
      const docs = await listSettlementCandidates({ side: "receivable", partnerId: customerId, unitId: null }, db);
      expect(docs.map((d) => d.documentNumber)).toEqual(["S-209301-T11"]);
      expect(docs[0].lines).toHaveLength(1);
      expect(docs[0].lines[0]).toMatchObject({ quantity: "1.0000", lineAmount: 100, surchargeUnitPrice: null });
    });
  });
});

describe("getSettlementForm", () => {
  test("対象取引は今の所属で、清算重量が未確定の明細は数量が null。取引先の候補は自組織を含まない", async () => {
    await withRollback(async (db) => {
      const c = await seedCategory(db, { pricingMode: "weight_settlement" });
      const partnerId = await seedPartner(db);
      const unconfirmed = await seedPurchaseLine(db, c, { gross: "100", date: "2093-01-12", partnerId });
      const adj = await seedAdjustmentCategory(db);
      const r = await saveSettlementUnit(
        USER,
        settlementForm({
          side: "payable",
          partnerId,
          documentIds: [unconfirmed.purchaseDocumentId],
          adjustments: [{ specId: adj.specId, quantity: "2", unitPrice: "50" }],
        }),
        db,
      );
      const form = await getSettlementForm("payable", r.id, db);
      expect(form).not.toBeNull();
      expect(form!.documents.map((d) => d.id)).toEqual([unconfirmed.purchaseDocumentId]);
      expect(form!.documents[0].lines[0]).toMatchObject({
        quantity: null,
        lineAmount: null,
        grossQuantity: "100.0000",
      });
      expect(form!.unit).toMatchObject({
        id: r.id,
        version: 1,
        partnerId,
        cashProgress: "unpaid",
        // 保存済みの所属に未確定の仕入がある（入出金を止める判定はこれ。下書きの対象取引ではない）
        amountUnconfirmed: true,
        statusResetWarning: false,
      });
      expect(form!.unit!.adjustments).toMatchObject([{ specId: adj.specId, sign: "add", amount: 100 }]);
      expect(form!.adjustmentItems.some((i) => i.specId === adj.specId)).toBe(true);
      expect(form!.partners.some((p) => p.id === partnerId)).toBe(true);

      const system = await db.select({ id: partners.id }).from(partners).where(eq(partners.isSystemCompany, true));
      expect(system.length).toBeGreaterThan(0);
      expect(form!.partners.some((p) => system.some((s) => s.id === p.id))).toBe(false);

      // side が違えば null、新規は unit が null
      expect(await getSettlementForm("receivable", r.id, db)).toBeNull();
      const blank = await getSettlementForm("payable", null, db);
      expect(blank).toMatchObject({ side: "payable", unit: null, documents: [] });
    });
  });
});

describe("readStatusResetWarning", () => {
  test("交付済の請求で true、未交付・未決済の請求で false、null で false", async () => {
    await withRollback(async (db) => {
      const c = await seedCategory(db);
      const customerId = await seedPartner(db, { isSupplier: false, isCustomer: true });
      await insertSale(db, { documentNumber: "S-209301-T21", salesDate: "2093-01-05", customerId }, [
        { specId: c.specId, sourcePartnerId: null, quantity: "1" },
      ]);
      const [sale] = await db
        .select({ id: salesDocuments.id })
        .from(salesDocuments)
        .where(eq(salesDocuments.documentNumber, "S-209301-T21"));
      const r = await saveSettlementUnit(
        USER,
        settlementForm({ side: "receivable", partnerId: customerId, documentIds: [sale.id] }),
        db,
      );
      expect(await readStatusResetWarning(db, r.id)).toBe(false);
      await setDeliveryStatus(USER, { id: r.id, version: 1, to: "delivered" }, db);
      expect(await readStatusResetWarning(db, r.id)).toBe(true);
      expect(await readStatusResetWarning(db, null)).toBe(false);
    });
  });
});

describe("readOffsetGuard（仕入・販売の相殺の超過の確認。設計 §5.7）", () => {
  test("取り消していない相殺の最新の額の合計・列の清算額・相殺上限（充当が無ければ清算額）。相殺が無い・null は null", async () => {
    await withRollback(async (db) => {
      const s = await seedOffsetParties(db);
      const R = await s.receivable("100");
      const [P1, P2, P3] = [await s.payable("25"), await s.payable("30"), await s.payable("10")];
      const o = (payableUnitId: string, amount: number) =>
        seedOffset(db, {
          partnerId: s.partnerId,
          receivableUnitId: R,
          payableUnitId,
          amount,
          offsetDate: "2098-02-01",
        });
      await o(P1, 2500);
      const O2 = await o(P2, 3000);
      await db
        .insert(offsetGenerations)
        .values({ offsetId: O2, generation: 2, amount: 1500, offsetDate: "2098-02-02" });
      const O3 = await o(P3, 999);
      await db.update(offsets).set(CANCEL_MARK).where(eq(offsets.id, O3));

      expect(await readOffsetGuard(db, R)).toEqual({ offsetTotal: 4000, clearingAmount: 10000, capacity: 10000 });
      expect(await readOffsetGuard(db, P1)).toEqual({ offsetTotal: 2500, clearingAmount: 2500, capacity: 2500 });
      expect(await readOffsetGuard(db, P3)).toBeNull();
      expect(await readOffsetGuard(db, null)).toBeNull();
    });
  });

  test("清算額 10,000・充当済みの入金 7,000・相殺 4,000（WinUI HasExcessOffsets が真になる形）→ 相殺上限 3,000", async () => {
    await withRollback(async (db) => {
      const s = await seedOffsetParties(db);
      const R = await s.receivable("100");
      const P = await s.payable("40");
      await seedOffset(db, {
        partnerId: s.partnerId,
        receivableUnitId: R,
        payableUnitId: P,
        amount: 4000,
        offsetDate: "2098-02-01",
      });
      await seedCash(db, {
        side: "receivable",
        partnerId: s.partnerId,
        amount: 7000,
        entryDate: "2098-02-02",
        unitId: R,
      });
      expect(await readOffsetGuard(db, R)).toEqual({ offsetTotal: 4000, clearingAmount: 10000, capacity: 3000 });
    });
  });
});

describe("readStatusResetWarning と入金（設計 §4.5）", () => {
  test("超過で充当を全部外された入金だけが残る請求でも true、その入金を取り消すと false", async () => {
    await withRollback(async (db) => {
      await db.insert(roundingRules).values({ target: "receivable", method: "floor", effectiveFrom: "2098-01-01" });
      const c = await seedCategory(db);
      const customerId = await seedPartner(db, { isSupplier: false, isCustomer: true });
      await insertSale(db, { documentNumber: "S-209801-T21", salesDate: "2098-01-05", customerId }, [
        { specId: c.specId, sourcePartnerId: null, quantity: "50", unitPriceTaxMode: "inclusive" },
      ]);
      const [sale] = await db
        .select({ id: salesDocuments.id })
        .from(salesDocuments)
        .where(eq(salesDocuments.documentNumber, "S-209801-T21"));
      const r = await saveSettlementUnit(
        USER,
        settlementForm({ side: "receivable", partnerId: customerId, documentIds: [sale.id], issueDate: "2098-01-31" }),
        db,
      );
      const { entryId } = await seedCash(db, {
        side: "receivable",
        partnerId: customerId,
        amount: 3000,
        entryDate: "2098-02-01",
        unitId: r.id,
      });
      // 充当は取り消し済み（超過で外された形）。請求は未交付・未決済のまま
      await db.update(cashAllocations).set({ cancelled: true }).where(eq(cashAllocations.settlementUnitId, r.id));
      expect(await readStatusResetWarning(db, r.id)).toBe(true);
      await db.update(cashEntries).set({ cancelled: true }).where(eq(cashEntries.id, entryId));
      expect(await readStatusResetWarning(db, r.id)).toBe(false);
    });
  });
});

describe("getSettlementForm の入金（設計 §4.9）", () => {
  test("入金情報は充当（取消を問わない）から辿った入金すべてを入金日の順に。未充当・取り消していない充当・差額", async () => {
    await withRollback(async (db) => {
      const s = await seedInvoices(db, "2098");
      const { unitId, edit } = await s.invoice("50");
      // 取り消した 1,000 の入金（充当も取消）。状態の列は書かない
      const cancelled = await seedCash(db, {
        side: "receivable",
        partnerId: s.customerId,
        amount: 1000,
        entryDate: "2098-02-01",
        unitId,
      });
      await db.update(cashEntries).set({ cancelled: true }).where(eq(cashEntries.id, cancelled.entryId));
      await db.update(cashAllocations).set({ cancelled: true }).where(eq(cashAllocations.id, cancelled.allocationId!));
      await postCash(
        USER,
        PostCashInput.parse({
          unitId,
          side: "receivable",
          amount: 7000,
          entryDate: "2098-02-03",
          memo: "振込",
        }),
        db,
      );

      const u = (await getSettlementForm("receivable", unitId, db))!.unit!;
      expect(u.targetAmount).toBe(5000);
      expect(u.difference).toBe(0);
      expect(u.partnerBalance).toBe(2000);
      expect(u.allocations).toEqual([expect.objectContaining({ amount: 5000 })]);
      expect(u.cashEntries).toEqual([
        { id: cancelled.entryId, entryDate: "2098-02-01", amount: 1000, memo: null, cancelled: true },
        { id: expect.any(String), entryDate: "2098-02-03", amount: 7000, memo: "振込", cancelled: false },
      ]);

      // 4,000 に減らして締め直す → 超過の充当は外れる（取消＋残す行）が、入金の行は同じ 2 行のまま
      await edit("40");
      const after = (await getSettlementForm("receivable", unitId, db))!.unit!;
      expect(after.targetAmount).toBe(4000);
      expect(after.partnerBalance).toBe(3000);
      expect(after.allocations).toEqual([expect.objectContaining({ amount: 4000 })]);
      expect(after.cashEntries.map((e) => [e.amount, e.cancelled])).toEqual([
        [1000, true],
        [7000, false],
      ]);
    });
  });

  test("新しい請求は入金なし・差額は対象額・未充当は 0", async () => {
    await withRollback(async (db) => {
      const s = await seedInvoices(db, "2098");
      const { unitId } = await s.invoice("30");
      const u = (await getSettlementForm("receivable", unitId, db))!.unit!;
      expect(u).toMatchObject({
        targetAmount: 3000,
        difference: 3000,
        partnerBalance: 0,
        allocations: [],
        cashEntries: [],
        amountUnconfirmed: false,
      });
    });
  });
});

describe("getCashEntryDetail", () => {
  test("700,000 の入金（500,000 を請求へ）と返金 200,000: 充当 1・返金 1・関連の返金 1。取り消すと充当・返金は空", async () => {
    await withRollback(async (db) => {
      const s = await seedInvoices(db, "2098");
      const x = await s.invoice("5000");
      await postCash(
        USER,
        PostCashInput.parse({ unitId: x.unitId, side: "receivable", amount: 700000, entryDate: "2098-08-20" }),
        db,
      );
      const [entry] = await db.select().from(cashEntries).where(eq(cashEntries.partnerId, s.customerId));
      await refundPartnerBalance(
        USER,
        RefundPartnerBalanceInput.parse({
          partnerId: s.customerId,
          side: "receivable",
          amount: 200000,
          refundDate: "2098-08-21",
        }),
        db,
      );
      const [refund] = await db
        .select()
        .from(cashEntries)
        .where(and(eq(cashEntries.partnerId, s.customerId), lt(cashEntries.amount, 0)));
      const [unit] = await db.select().from(settlementUnits).where(eq(settlementUnits.id, x.unitId));

      expect(await getCashEntryDetail(entry.id, db)).toEqual({
        id: entry.id,
        side: "receivable",
        partnerId: s.customerId,
        amount: 700000,
        entryDate: "2098-08-20",
        memo: entry.memo,
        cancelled: false,
        claims: [{ unitId: x.unitId, unitNumber: unit.unitNumber, amount: 500000, allocationDate: "2098-08-20" }],
        refunds: [{ amount: 200000, refundDate: "2098-08-21" }],
        related: [{ id: refund.id, amount: -200000 }],
      });

      await cancelCashEntry(
        USER,
        CancelCashEntryInput.parse({
          entryId: entry.id,
          cancelRefundIds: [refund.id],
          ...(await seenOf(db, entry.id)),
        }),
        db,
      );
      expect(await getCashEntryDetail(entry.id, db)).toMatchObject({
        cancelled: true,
        claims: [],
        refunds: [],
        related: [],
      });
      expect(await getCashEntryDetail(crypto.randomUUID(), db)).toBeNull();
    });
  });

  test("返金の入金そのものが取り消されていれば（返金充当は生きている旧データ）、内訳の返金に出さない（WinUI SBS:1491）", async () => {
    await withRollback(async (db) => {
      const s = await seedInvoices(db, "2098");
      const x = await s.invoice("10");
      const entryId = await seedCash(db, {
        side: "receivable",
        partnerId: s.customerId,
        amount: 3000,
        entryDate: "2098-08-20",
        unitId: x.unitId,
        allocated: 1000,
      }).then((r) => r.entryId);
      await refundPartnerBalance(
        USER,
        RefundPartnerBalanceInput.parse({
          partnerId: s.customerId,
          side: "receivable",
          amount: 500,
          refundDate: "2098-08-21",
        }),
        db,
      );
      expect((await getCashEntryDetail(entryId, db))!.refunds).toHaveLength(1);
      await db.update(cashEntries).set(CANCEL_MARK).where(lt(cashEntries.amount, 0));
      expect((await getCashEntryDetail(entryId, db))!.refunds).toEqual([]);
    });
  });
});

describe("getSettlementForm の相殺（設計 §6.1・§6.2）", () => {
  test("R–P 2,500（メモ「m」）: 行に相手の番号・名前・清算額。自分の残枠は相殺上限。相手の残りが 0 でも結んでいれば候補。別の取引先・削除済・同じ side・取り消した相殺は出ない", async () => {
    await withRollback(async (db) => {
      const s = await seedOffsetParties(db);
      const { partnerId } = s;
      const R = await s.receivable("100");
      // 充当 1,000 → R の相殺上限は 9,000（清算額 10,000 とは別の値）
      await seedCash(db, { side: "receivable", partnerId, amount: 1000, entryDate: "2098-02-01", unitId: R });
      const R2 = await s.receivable("100");
      const P = await s.payable("25");
      // P は R2 と 2,500 結んでいるので、R から見た P の残りは 0
      await seedOffset(db, {
        partnerId,
        receivableUnitId: R2,
        payableUnitId: P,
        amount: 2500,
        offsetDate: "2098-02-01",
      });
      await seedOffset(db, {
        partnerId,
        receivableUnitId: R,
        payableUnitId: P,
        amount: 2500,
        offsetDate: "2098-02-05",
        memo: "m",
      });
      const free = await s.payable("30");
      // 残り 0 で結んでいない → 出ない
      const full = await s.payable("10");
      await seedOffset(db, {
        partnerId,
        receivableUnitId: R2,
        payableUnitId: full,
        amount: 1000,
        offsetDate: "2098-02-01",
      });
      // 取り消した相殺 → 行に出ず、相手は結んでいない候補
      const cancelled = await s.payable("20");
      const cancelledId = await seedOffset(db, {
        partnerId,
        receivableUnitId: R,
        payableUnitId: cancelled,
        amount: 2000,
        offsetDate: "2098-02-03",
      });
      await db.update(offsets).set(CANCEL_MARK).where(eq(offsets.id, cancelledId));
      // 清算重量未確定の相手と結んでいる（額 0）→ 候補に出て amountUnconfirmed
      const unconfirmed = await s.payable("");
      await seedOffset(db, {
        partnerId,
        receivableUnitId: R,
        payableUnitId: unconfirmed,
        amount: 0,
        offsetDate: "2098-02-06",
      });
      await s.payable("10", await seedPartner(db));
      const voided = await s.payable("10");
      await voidSettlementUnit(USER, { id: voided, version: 1 }, db);

      const unit = (await getSettlementForm("receivable", R, db))!.unit!;
      const [pRow] = await db.select().from(settlementUnits).where(eq(settlementUnits.id, P));
      expect(unit.offsets).toEqual([
        {
          id: expect.any(String),
          counterpartId: P,
          counterpartNumber: pRow.unitNumber,
          counterpartName: pRow.name,
          counterpartTargetBefore: 2500,
          amount: 2500,
          memo: "m",
          date: "2098-02-05",
        },
        expect.objectContaining({ counterpartId: unconfirmed, amount: 0, memo: null, date: "2098-02-06" }),
      ]);
      expect(unit.carryoverAmount).toBe(0);
      expect(unit.offsetDialog).toMatchObject({ clearingAmount: 10000, ownRoom: 9000 });

      const numbers = new Map(
        (await db.select({ id: settlementUnits.id, n: settlementUnits.unitNumber }).from(settlementUnits)).map((u) => [
          u.id,
          u.n,
        ]),
      );
      const expected = [P, free, cancelled, unconfirmed].sort((a, b) => (numbers.get(a)! < numbers.get(b)! ? 1 : -1));
      const candidates = unit.offsetDialog.candidates;
      expect(candidates.map((c) => c.unitId)).toEqual(expected);
      expect(candidates.find((c) => c.unitId === P)).toMatchObject({
        unitNumber: pRow.unitNumber,
        name: pRow.name,
        room: 0,
        linked: true,
        amountUnconfirmed: false,
        clearingAmount: 2500,
        offsetAmount: pRow.offsetAmount,
        targetAmount: pRow.targetAmount,
        documents: [expect.stringMatching(/^2098\/01\/10 {2}· {2}合計 /)],
      });
      expect(candidates.find((c) => c.unitId === free)).toMatchObject({ room: 3000, linked: false });
      expect(candidates.find((c) => c.unitId === cancelled)).toMatchObject({ room: 2000, linked: false });
      expect(candidates.find((c) => c.unitId === unconfirmed)).toMatchObject({ linked: true, amountUnconfirmed: true });
    });
  });

  test("支払の詳細から: 行は相手の請求、候補は請求（番号の降順）、自分の残枠は支払の相殺上限", async () => {
    await withRollback(async (db) => {
      const s = await seedOffsetParties(db);
      const { partnerId } = s;
      const P = await s.payable("40");
      const R = await s.receivable("100");
      const R2 = await s.receivable("10");
      await seedOffset(db, {
        partnerId,
        receivableUnitId: R,
        payableUnitId: P,
        amount: 1500,
        offsetDate: "2098-02-05",
        memo: "p",
      });

      const unit = (await getSettlementForm("payable", P, db))!.unit!;
      const [rRow] = await db.select().from(settlementUnits).where(eq(settlementUnits.id, R));
      expect(unit.offsets).toEqual([
        {
          id: expect.any(String),
          counterpartId: R,
          counterpartNumber: rRow.unitNumber,
          counterpartName: rRow.name,
          counterpartTargetBefore: 10000,
          amount: 1500,
          memo: "p",
          date: "2098-02-05",
        },
      ]);
      expect(unit.offsetDialog).toMatchObject({ clearingAmount: 4000, ownRoom: 4000 });
      const candidates = unit.offsetDialog.candidates;
      expect(new Set(candidates.map((c) => c.unitId))).toEqual(new Set([R, R2]));
      expect(candidates.map((c) => c.unitNumber)).toEqual(
        candidates
          .map((c) => c.unitNumber)
          .sort()
          .reverse(),
      );
      expect(candidates.find((c) => c.unitId === R)).toMatchObject({
        room: 10000,
        linked: true,
        amountUnconfirmed: false,
        documents: [expect.stringMatching(/^2098\/01\/05 {2}· {2}合計 /)],
      });
    });
  });

  test("旧データ: 相手が別の取引先の相殺も行に出る（落ちない）。相手が削除済みの相殺は出ない", async () => {
    await withRollback(async (db) => {
      const s = await seedOffsetParties(db);
      const { partnerId } = s;
      const R = await s.receivable("100");
      const foreign = await s.payable("20", await seedPartner(db));
      await seedOffset(db, {
        partnerId,
        receivableUnitId: R,
        payableUnitId: foreign,
        amount: 2000,
        offsetDate: "2098-02-05",
      });
      const voided = await s.payable("10");
      await seedOffset(db, {
        partnerId,
        receivableUnitId: R,
        payableUnitId: voided,
        amount: 1000,
        offsetDate: "2098-02-06",
      });
      await db.update(settlementUnits).set({ voidedAt: new Date() }).where(eq(settlementUnits.id, voided));

      const unit = (await getSettlementForm("receivable", R, db))!.unit!;
      expect(unit.offsets).toMatchObject([{ counterpartId: foreign, counterpartTargetBefore: 2000, amount: 2000 }]);
      expect(unit.offsetDialog.candidates.map((c) => c.unitId)).toEqual([]);
    });
  });
});

describe("SettlementQueryTests", () => {
  test("QuerySettlementsForUnit_returns_offsets_and_carryovers: R に相殺 R–P 100 と繰越 X → R 300、取引先に未充当の入金 50 → R は相殺 1・繰越 1（受入）・入金なし、X は送出 1", async () => {
    await withRollback(async (db) => {
      const s = await seedOffsetParties(db);
      const { partnerId } = s;
      const X = await s.receivable("10", { issueDate: "2098-01-15" });
      const R = await s.receivable("100");
      const P = await s.payable("10");
      await seedOffset(db, { partnerId, receivableUnitId: R, payableUnitId: P, amount: 100, offsetDate: "2098-02-01" });
      await seedCarryover(db, {
        partnerId,
        side: "receivable",
        fromUnitId: X,
        toUnitId: R,
        amount: 300,
        carryoverDate: "2098-02-02",
      });
      await seedCash(db, { side: "receivable", partnerId, amount: 50, entryDate: "2098-02-03" });

      const r = (await getSettlementForm("receivable", R, db))!.unit!;
      const [x] = await db.select().from(settlementUnits).where(eq(settlementUnits.id, X));
      const [rRow] = await db.select().from(settlementUnits).where(eq(settlementUnits.id, R));
      expect(r.offsets).toMatchObject([{ counterpartId: P, amount: 100 }]);
      expect(r.carryovers).toEqual([
        {
          id: expect.any(String),
          direction: "in",
          counterpartId: X,
          counterpartNumber: x.unitNumber,
          counterpartName: x.name,
          amount: 300,
          date: "2098-02-02",
        },
      ]);
      expect(r.cashEntries).toEqual([]);
      const xUnit = (await getSettlementForm("receivable", X, db))!.unit!;
      expect(xUnit.carryovers).toEqual([
        expect.objectContaining({
          direction: "out",
          counterpartId: R,
          counterpartNumber: rRow.unitNumber,
          counterpartName: rRow.name,
          amount: 300,
        }),
      ]);
    });
  });
});

describe("getSettlementForm の繰越の候補（設計 §4.5・§6.1）", () => {
  test("先 B（08-31）: 前の発行日で差額（列）> 0 の元が 発行日 → 番号 の順。同じ日・差額 0・外へ繰り越し済み・別の取引先は出ない", async () => {
    await withRollback(async (db) => {
      const s = await seedOffsetParties(db);
      const { partnerId } = s;
      const B = await s.receivable("10", { issueDate: "2098-08-31" });
      const A = await s.receivable("35", { issueDate: "2098-07-31" });
      // 作った順と発行日の順を変える
      const A0 = await s.receivable("10", { issueDate: "2098-06-30" });
      const A2 = await s.receivable("20", { issueDate: "2098-07-31" });
      await s.receivable("10", { issueDate: "2098-08-31" });
      const zero = await s.receivable("10", { issueDate: "2098-07-01" });
      await db.update(settlementUnits).set({ difference: 0 }).where(eq(settlementUnits.id, zero));
      const carried = await s.receivable("10", { issueDate: "2098-07-02" });
      const D = await s.receivable("10", { issueDate: "2098-09-30" });
      await seedCarryover(db, {
        partnerId,
        side: "receivable",
        fromUnitId: carried,
        toUnitId: D,
        amount: 1000,
        carryoverDate: "2098-09-30",
      });
      await (await seedOffsetParties(db)).receivable("10", { issueDate: "2098-07-31" });
      // 差額は列の値（今の値 3,500 とずらす）
      await db.update(settlementUnits).set({ difference: 1234 }).where(eq(settlementUnits.id, A));
      // 同じ発行日の 2 件は、後から作った A2 の番号を小さくする（Ordinal で "R-10" < "R-9"）
      const prefix = `T${crypto.randomUUID().slice(0, 8)}`;
      await db
        .update(settlementUnits)
        .set({ unitNumber: `${prefix}-9` })
        .where(eq(settlementUnits.id, A));
      await db
        .update(settlementUnits)
        .set({ unitNumber: `${prefix}-10` })
        .where(eq(settlementUnits.id, A2));

      const unit = (await getSettlementForm("receivable", B, db))!.unit!;
      expect(unit.carryoverCandidates.map((c) => c.unitId)).toEqual([A0, A2, A]);
      const [a] = await db.select().from(settlementUnits).where(eq(settlementUnits.id, A));
      expect(unit.carryoverCandidates.find((c) => c.unitId === A)).toEqual({
        unitId: A,
        unitNumber: `${prefix}-9`,
        name: a.name,
        difference: 1234,
      });
    });
  });

  test("支払: 清算重量未確定の支払は元に出ない（仮決定 42）", async () => {
    await withRollback(async (db) => {
      const s = await seedOffsetParties(db);
      const B = await s.payable("10", s.partnerId, { issueDate: "2098-08-31" });
      const unconfirmed = await s.payable("", s.partnerId, { issueDate: "2098-07-31" });
      await db.update(settlementUnits).set({ difference: 1000 }).where(eq(settlementUnits.id, unconfirmed));
      const P1 = await s.payable("10", s.partnerId, { issueDate: "2098-07-31" });

      const unit = (await getSettlementForm("payable", B, db))!.unit!;
      expect(unit.carryoverCandidates.map((c) => c.unitId)).toEqual([P1]);
    });
  });
});

describe("getSettlementForm の印刷内容調整の選択肢（印刷 B 設計 §3.4）", () => {
  test("品目は休止していないもの（並び順 → 名前）、仕入先は自組織でない仕入先（休止中も含む。作成日の新しい順）。保存済みの休止品目は先頭。支払は null", async () => {
    await withRollback(async (db) => {
      const c = await seedCategory(db);
      const item = async (name: string, o: { sortOrder?: number; isSuspended?: boolean } = {}) =>
        (
          await db
            .insert(items)
            .values({ categoryId: c.categoryId, unitId: c.unitId, name, ...o })
            .returning({ id: items.id })
        )[0].id;
      const second = await item("選択肢T-B", { sortOrder: -1000 });
      const first = await item("選択肢T-A", { sortOrder: -1000 });
      const suspended = await item("選択肢T-休", { isSuspended: true });
      const older = await seedPartner(db, { createdAt: new Date("2093-01-01T00:00:00Z") });
      const newer = await seedPartner(db, { createdAt: new Date("2093-01-02T00:00:00Z"), isSuspended: true });
      const customerOnly = await seedPartner(db, { isSupplier: false, isCustomer: true });
      const [system] = await db.select({ id: partners.id }).from(partners).where(eq(partners.isSystemCompany, true));

      const customerId = await seedPartner(db, { isSupplier: false, isCustomer: true });
      const r = await saveSettlementUnit(USER, settlementForm({ side: "receivable", partnerId: customerId }), db);
      const group = {
        id: crypto.randomUUID(),
        sortOrder: 0,
        displayDate: null,
        displayItemId: suspended,
        displayPartnerId: null,
        memo: null,
        showSpec: false,
        members: [],
      };
      await db
        .update(settlementUnits)
        .set({ printLayout: { mergeGroups: [group], lineSpecs: [] } })
        .where(eq(settlementUnits.id, r.id));

      const o = (await getSettlementForm("receivable", r.id, db))!.unit!.printLayoutOptions!;
      const ids = (xs: { id: string }[]) => xs.map((x) => x.id);
      expect(o.items[0]).toEqual({ id: suspended, name: "選択肢T-休", extra: true });
      expect(o.items.slice(1).every((i) => !i.extra)).toBe(true);
      const itemIds = ids(o.items);
      expect(itemIds.indexOf(first)).toBeLessThan(itemIds.indexOf(second));
      expect(itemIds.filter((id) => id === suspended)).toHaveLength(1);
      const supplierIds = ids(o.suppliers);
      expect(supplierIds).toEqual(expect.arrayContaining([older, newer]));
      expect(supplierIds.indexOf(newer)).toBeLessThan(supplierIds.indexOf(older));
      expect(supplierIds).not.toContain(customerOnly);
      if (system) expect(supplierIds).not.toContain(system.id);

      const payableId = await seedPartner(db);
      const p = await saveSettlementUnit(USER, settlementForm({ side: "payable", partnerId: payableId }), db);
      expect((await getSettlementForm("payable", p.id, db))!.unit!.printLayoutOptions).toBeNull();
    });
  });
});
