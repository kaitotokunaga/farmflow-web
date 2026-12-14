// 責務: 仕入の明細の確定・取り消しと、確定した明細の守り（仕入側）を実 Postgres で確かめる（ロールバックで後片付け）
import { asc, eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { listAllocationCandidates } from "@/features/sales";
import type { Db } from "@/platform/db/client";
import { purchaseDocuments, purchaseDocumentVersions, purchaseLines, settlementUnits } from "@/platform/db/schema";
import { BusinessError, CONFLICT_MESSAGE } from "@/platform/errors";
import {
  harvestForm,
  harvestLine,
  lineForm,
  purchaseForm,
  seedCategory,
  seedHarvestCategory,
  seedPartner,
  USER,
} from "@/testing/purchase-fixtures";
import { withRollback } from "@/testing/with-rollback";

import {
  FIX_NOT_WEIGHT_MESSAGE,
  FIX_PAID_MESSAGE,
  FIX_REQUIRES_QUANTITY_MESSAGE,
  fixedLineMessage,
  FixLineInput,
} from "../rules/line-fix";
import { SplitLineInput } from "../rules/line-split";
import { PurchaseSnapshot } from "../rules/version-snapshot";
import { deleteHarvest, deletePurchase } from "./delete-purchase";
import { fixPurchaseLine, unfixPurchaseLine } from "./fix-purchase-line";
import { saveHarvest } from "./save-harvest";
import { savePurchase } from "./save-purchase";
import { splitPurchaseLine } from "./split-purchase-line";

const linesOf = (db: Db, id: string) =>
  db.select().from(purchaseLines).where(eq(purchaseLines.documentId, id)).orderBy(asc(purchaseLines.lineNo));
const versionsOf = (db: Db, id: string) =>
  db
    .select()
    .from(purchaseDocumentVersions)
    .where(eq(purchaseDocumentVersions.documentId, id))
    .orderBy(asc(purchaseDocumentVersions.version));
const key = (documentId: string, lineId: string, version: number) =>
  FixLineInput.parse({ documentId, version, lineId });

const rejects = async (p: Promise<unknown>, message: string) => {
  const e = await p.then(
    () => null,
    (err: unknown) => err,
  );
  expect(e).toBeInstanceOf(BusinessError);
  expect((e as BusinessError).message).toBe(message);
};

/** 重量清算の区分に、明細 2 つ（総重量 500・清算重量 480 と、総重量 300・清算重量なし）の仕入 */
async function setup(db: Db) {
  const c = await seedCategory(db, { pricingMode: "weight_settlement", splitInventoryBySupplier: true });
  const partnerId = await seedPartner(db);
  const line = (gross: string, quantity: string, unitPrice = "100", id: string | null = null) =>
    lineForm({ id, specId: c.specId, pricingMode: "weight_settlement", grossQuantity: gross, quantity, unitPrice });
  const form = (lines: ReturnType<typeof line>[], o: { id?: string; version?: number; partnerId?: string } = {}) =>
    purchaseForm({ categoryId: c.categoryId, partnerId, lines, ...o });
  const { id } = await savePurchase(USER, form([line("500", "480"), line("300", "")]), db);
  const [l1, l2] = await linesOf(db, id);
  return { ...c, id, l1, l2, line, form, partnerId };
}

describe("fixPurchaseLine / unfixPurchaseLine", () => {
  it("確定すると fixed_at が入り版が 1 増える（スナップショットに fixedAt）。取り消すと null に戻り、また版が増える", () =>
    withRollback(async (db) => {
      const s = await setup(db);
      expect(await fixPurchaseLine(USER, key(s.id, s.l1.id, 1), db)).toEqual({ id: s.id, version: 2 });
      const [l1] = await linesOf(db, s.id);
      expect(l1.fixedAt).not.toBeNull();
      let vs = await versionsOf(db, s.id);
      expect(vs.map((v) => [v.version, v.change])).toEqual([
        [1, "created"],
        [2, "updated"],
      ]);
      expect(PurchaseSnapshot.parse(vs[1].snapshot).lines[0].fixedAt).not.toBeNull();

      await expect(unfixPurchaseLine(USER, key(s.id, s.l1.id, 1), db)).rejects.toThrow(CONFLICT_MESSAGE);
      expect(await unfixPurchaseLine(USER, key(s.id, s.l1.id, 2), db)).toEqual({ id: s.id, version: 3 });
      expect((await linesOf(db, s.id))[0].fixedAt).toBeNull();
      vs = await versionsOf(db, s.id);
      expect(PurchaseSnapshot.parse(vs[2].snapshot).lines[0].fixedAt).toBeNull();
    }));

  it("清算重量なし・標準の区分・支払に入っている明細は文言で拒み、何も変わらない", () =>
    withRollback(async (db) => {
      const s = await setup(db);
      await rejects(fixPurchaseLine(USER, key(s.id, s.l2.id, 1), db), FIX_REQUIRES_QUANTITY_MESSAGE);

      const std = await seedCategory(db);
      const p = await savePurchase(
        USER,
        purchaseForm({ ...std, partnerId: s.partnerId, lines: [lineForm({ specId: std.specId })] }),
        db,
      );
      const [sl] = await linesOf(db, p.id);
      await rejects(fixPurchaseLine(USER, key(p.id, sl.id, 1), db), FIX_NOT_WEIGHT_MESSAGE);

      await fixPurchaseLine(USER, key(s.id, s.l1.id, 1), db);
      const [u] = await db
        .insert(settlementUnits)
        .values({
          side: "payable",
          unitNumber: "S-T-0930",
          partnerId: s.partnerId,
          name: "支払T",
          issueDate: "2090-01-31",
        })
        .returning({ id: settlementUnits.id });
      await db.update(purchaseDocuments).set({ settlementUnitId: u.id }).where(eq(purchaseDocuments.id, s.id));
      await rejects(unfixPurchaseLine(USER, key(s.id, s.l1.id, 2), db), FIX_PAID_MESSAGE);
      expect((await linesOf(db, s.id))[0].fixedAt).not.toBeNull();
      expect(await versionsOf(db, s.id)).toHaveLength(2);
      // 確定は金額を変えないので支払も締め直さない
      expect((await db.select().from(settlementUnits).where(eq(settlementUnits.id, u.id)))[0].version).toBe(1);
    }));

  it("確定した明細: 総重量・清算重量・仕入先の変更、明細の削除、伝票の取消、振り分けは拒む。単価だけの保存は通る", () =>
    withRollback(async (db) => {
      const s = await setup(db);
      await fixPurchaseLine(USER, key(s.id, s.l1.id, 1), db);
      const edit = (lines: ReturnType<typeof s.line>[], partnerId = s.partnerId) =>
        savePurchase(USER, s.form(lines, { id: s.id, version: 2, partnerId }), db);
      const l2 = s.line("300", "", "100", s.l2.id);

      await rejects(edit([s.line("510", "480", "100", s.l1.id), l2]), fixedLineMessage(1, "総重量を変えられません"));
      await rejects(edit([s.line("500", "470", "100", s.l1.id), l2]), fixedLineMessage(1, "清算重量を変えられません"));
      await rejects(edit([l2]), fixedLineMessage(1, "消せません"));
      const other = await seedPartner(db);
      await rejects(
        edit([s.line("500", "480", "100", s.l1.id), l2], other),
        fixedLineMessage(1, "仕入先を変えられません"),
      );
      await rejects(deletePurchase(USER, { id: s.id, version: 2 }, db), fixedLineMessage(1, "仕入を削除できません"));
      await rejects(
        splitPurchaseLine(
          USER,
          SplitLineInput.parse({
            documentId: s.id,
            version: 2,
            lineId: s.l1.id,
            grossQuantity: "100",
            quantity: "90",
            unitPrice: "100",
          }),
          db,
        ),
        fixedLineMessage(1, "振り分けられません"),
      );

      // 単価（とメモ）は直せる。確定はそのまま
      expect((await edit([s.line("500", "480.0", "120", s.l1.id), l2])).id).toBe(s.id);
      const [l1] = await linesOf(db, s.id);
      expect(l1).toMatchObject({ unitPrice: "120.0000" });
      expect(l1.fixedAt).not.toBeNull();
    }));

  it("収穫の明細も確定・取り消しでき、確定した明細の数量の変更と収穫の取消は拒む（Review Focus 5）", () =>
    withRollback(async (db) => {
      const c = await seedHarvestCategory(db, { pricingMode: "weight_settlement" });
      const { id } = await saveHarvest(
        USER,
        harvestForm({ lines: [harvestLine({ specId: c.specId, quantity: "80" })] }),
        db,
      );
      const [hl] = await linesOf(db, id);
      expect(await fixPurchaseLine(USER, key(id, hl.id, 1), db)).toEqual({ id, version: 2 });
      await rejects(
        saveHarvest(
          USER,
          harvestForm({ id, version: 2, lines: [harvestLine({ id: hl.id, specId: c.specId, quantity: "70" })] }),
          db,
        ),
        fixedLineMessage(1, "総重量を変えられません"),
      );
      await rejects(deleteHarvest(USER, { id, version: 2 }, db), fixedLineMessage(1, "仕入を削除できません"));
      await unfixPurchaseLine(USER, key(id, hl.id, 2), db);
      expect((await linesOf(db, id))[0].fixedAt).toBeNull();
    }));

  it("紐づけの候補: 清算重量ありで未確定は出る（Review Focus 1）、確定すると出ない、取り消すと出る（Review Focus 2）", () =>
    withRollback(async (db) => {
      const s = await setup(db);
      const candidates = async () =>
        (await listAllocationCandidates({ specId: s.specId, excludeSalesDocumentId: null }, db)).map(
          (c) => c.purchaseLineId,
        );
      expect(await candidates()).toEqual([s.l1.id, s.l2.id]);
      await fixPurchaseLine(USER, key(s.id, s.l1.id, 1), db);
      expect(await candidates()).toEqual([s.l2.id]);
      await unfixPurchaseLine(USER, key(s.id, s.l1.id, 2), db);
      expect(await candidates()).toEqual([s.l1.id, s.l2.id]);
    }));
});
