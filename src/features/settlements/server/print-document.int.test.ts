// 責務: 帳票の読み取り（getPrintDocument。印刷 A 設計 §4.1・§4.2）の結合テスト。判定（側・取消・未確定・lines の無い版）と、
//       今読む値（入金繰越額・相殺の相手の番号・繰越の元）。WinUI SettlementPrintAssemblerTests の残り 2 件を含む。日付は 2098 年
import { desc, eq } from "drizzle-orm";
import { describe, expect, test } from "vitest";

import type { Db } from "@/platform/db/client";
import { offsets, settlementUnitVersions, settlementUnits } from "@/platform/db/schema";
import { CANCEL_MARK } from "@/platform/tx/cancel-mark";
import { appendVersion } from "@/platform/tx/version";
import { USER } from "@/testing/purchase-fixtures";
import { seedCash, seedOffset, seedOffsetParties } from "@/testing/settlement-fixtures";
import { withRollback } from "@/testing/with-rollback";

import { ImportCarryoversInput } from "../rules/carryover";
import { formatDate } from "../rules/print-text";
import { importCarryovers } from "./import-carryovers";
import { getPrintDocument, type PrintDocumentResult } from "./print-document";
import { voidSettlementUnit } from "./void-settlement-unit";

const unitRow = async (db: Db, id: string) =>
  (await db.select().from(settlementUnits).where(eq(settlementUnits.id, id)))[0];
const okDoc = (r: PrintDocumentResult) => {
  if (r.status !== "ok") throw new Error(`status: ${r.status}`);
  return r.document;
};

describe("getPrintDocument", () => {
  test("締めた請求 → ok。金額・明細・メタは締めの値と今の行", async () => {
    await withRollback(async (db) => {
      const s = await seedOffsetParties(db);
      const R = await s.receivable("100");
      const secret = "社外秘のメモ-print";
      await db.update(settlementUnits).set({ internalMemo: secret }).where(eq(settlementUnits.id, R));
      const row = await unitRow(db, R);
      const doc = okDoc(await getPrintDocument("receivable", R, db));
      // 内部メモは帳票のどこにも出さない
      expect(doc.remarks).not.toContain(secret);
      expect(JSON.stringify(doc)).not.toContain(secret);
      expect(doc.title).toBe("請求書");
      expect(doc.amount).toEqual({ label: "ご請求金額（税込）", value: "¥10,000" });
      expect(doc.tables).toHaveLength(1);
      expect(doc.tables[0].rows).toHaveLength(1);
      expect(doc.meta.slice(0, 2)).toEqual([
        { label: "発行日", value: formatDate("2098-01-31") },
        { label: "請求番号", value: row.unitNumber },
      ]);
      expect(doc.previous).toBeNull();
      expect(doc.offsetTotals).toBeNull();
    });
  });

  test("別の側の id・取り消し済み・無い id → not_found", async () => {
    await withRollback(async (db) => {
      const s = await seedOffsetParties(db);
      const R = await s.receivable("100");
      const V = await s.receivable("10");
      await voidSettlementUnit(USER, { id: V, version: (await unitRow(db, V)).version }, db);
      expect(await getPrintDocument("payable", R, db)).toEqual({ status: "not_found" });
      expect(await getPrintDocument("receivable", V, db)).toEqual({ status: "not_found" });
      expect(await getPrintDocument("receivable", crypto.randomUUID(), db)).toEqual({ status: "not_found" });
    });
  });

  test("清算重量が未確定の支払 → weight_unconfirmed", async () => {
    await withRollback(async (db) => {
      const s = await seedOffsetParties(db);
      const P = await s.payable("");
      expect(await getPrintDocument("payable", P, db)).toEqual({ status: "weight_unconfirmed" });
    });
  });

  test("最新の版に lines が無い（旧のリビジョンの列だけ）→ no_lines", async () => {
    await withRollback(async (db) => {
      const s = await seedOffsetParties(db);
      const R = await s.receivable("100");
      const [latest] = await db
        .select({ version: settlementUnitVersions.version, snapshot: settlementUnitVersions.snapshot })
        .from(settlementUnitVersions)
        .where(eq(settlementUnitVersions.unitId, R))
        .orderBy(desc(settlementUnitVersions.version))
        .limit(1);
      const { format, header, amounts, taxBuckets } = latest.snapshot as Record<string, unknown>;
      await appendVersion(db, "settlementUnit", R, latest.version + 1, "reclosed", {
        format,
        header,
        amounts,
        taxBuckets,
      });
      expect(await getPrintDocument("receivable", R, db)).toEqual({ status: "no_lines" });
    });
  });

  test("Carryover_applied_amount_uses_allocation_date_not_issue_date: 入金日より後の充当だけ入金繰越額。金額の欄から引く", async () => {
    await withRollback(async (db) => {
      const s = await seedOffsetParties(db);
      const R = await s.receivable("15", { issueDate: "2098-01-12" });
      // 入金 1,000（08-15）のうち 800 を 08-20 に充当 → 入金繰越。発行日（01-12）ではなく充当日で決まる
      await seedCash(db, {
        side: "receivable",
        partnerId: s.partnerId,
        amount: 1000,
        entryDate: "2098-08-15",
        unitId: R,
        allocated: 800,
        allocationDate: "2098-08-20",
      });
      // 入金日と同じ日の充当は入金繰越でない
      await seedCash(db, {
        side: "receivable",
        partnerId: s.partnerId,
        amount: 300,
        entryDate: "2098-08-20",
        unitId: R,
      });
      const doc = okDoc(await getPrintDocument("receivable", R, db));
      expect(doc.offsetTotals).toEqual([
        { label: "入金繰越額", value: "-¥800" },
        { label: "請求額", value: "¥700", final: true },
      ]);
      expect(doc.amount.value).toBe("¥700");
    });
  });

  test("支払: 出金日より後の充当だけ支払繰越額。入金繰越額は出さず、支払額から引く", async () => {
    await withRollback(async (db) => {
      const s = await seedOffsetParties(db);
      const P = await s.payable("15", undefined, { issueDate: "2098-01-12" });
      await seedCash(db, {
        side: "payable",
        partnerId: s.partnerId,
        amount: 1000,
        entryDate: "2098-08-15",
        unitId: P,
        allocated: 800,
        allocationDate: "2098-08-20",
      });
      await seedCash(db, { side: "payable", partnerId: s.partnerId, amount: 300, entryDate: "2098-08-20", unitId: P });
      const doc = okDoc(await getPrintDocument("payable", P, db));
      expect(doc.offsetTotals).toEqual([
        { label: "支払繰越額", value: "-¥800" },
        { label: "支払額", value: "¥700", final: true },
      ]);
      expect(doc.amount.value).toBe("¥700");
    });
  });

  test("Remarks_include_offset_counterpart_unit_numbers: 生きている相殺の相手の番号を序数順で備考に（trim し、後から作り後から結んだ小さい番号が先）", async () => {
    await withRollback(async (db) => {
      const s = await seedOffsetParties(db);
      const R = await s.receivable("100");
      const P1 = await s.payable("10");
      const P2 = await s.payable("5");
      const P3 = await s.payable("3");
      const offset = (payableUnitId: string, amount: number, offsetDate: string) =>
        seedOffset(db, { partnerId: s.partnerId, receivableUnitId: R, payableUnitId, amount, offsetDate });
      // 後から作った P2 の番号を P1 より小さくする（行の順・結んだ順のどちらとも序数順が逆になる入力）
      const small = "PAY-000000-001";
      await db
        .update(settlementUnits)
        .set({ unitNumber: ` ${small} ` })
        .where(eq(settlementUnits.id, P2));
      await offset(P1, 1000, "2098-02-01");
      await offset(P2, 500, "2098-02-10");
      // 取り消した相殺の相手（P3）は出さない
      const cancelled = await offset(P3, 100, "2098-02-12");
      await db.update(offsets).set(CANCEL_MARK).where(eq(offsets.id, cancelled));
      const n1 = (await unitRow(db, P1)).unitNumber;

      const doc = okDoc(await getPrintDocument("receivable", R, db));
      expect(doc.remarks).toBe(`支払明細書 ${small}、${n1} と相殺しています。`);
    });
  });

  test("繰越のある請求 → previous の 3 行（前回請求金額 = 元の対象額の合計、入金額 = 元の充当の合計）", async () => {
    await withRollback(async (db) => {
      const s = await seedOffsetParties(db);
      const A = await s.receivable("50", { issueDate: "2098-01-10" });
      await seedCash(db, {
        side: "receivable",
        partnerId: s.partnerId,
        amount: 2000,
        entryDate: "2098-01-15",
        unitId: A,
      });
      const B = await s.receivable("100", { issueDate: "2098-01-31" });
      await importCarryovers(
        USER,
        ImportCarryoversInput.parse({
          unitId: B,
          side: "receivable",
          version: (await unitRow(db, B)).version,
          fromUnitIds: [A],
        }),
        "2098-02-01",
        db,
      );
      const doc = okDoc(await getPrintDocument("receivable", B, db));
      // WinUI ComputeCarryoverSourceSnapshot: 元の ComputeTargetAmount（清算 5,000 − 送り出した繰越 3,000）と充当 2,000
      expect(doc.previous).toEqual({
        rows: [
          { label: "前回請求金額（税込）", value: "¥2,000" },
          { label: "入金額", value: "¥2,000" },
          { label: "繰越金額", value: "¥3,000" },
        ],
      });
      expect(doc.amount.value).toBe("¥13,000");
    });
  });
});
