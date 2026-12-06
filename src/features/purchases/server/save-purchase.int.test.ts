// 責務: 仕入の保存（採番・端数・明細・付帯・版・拒む場合）を実 Postgres で確かめる（ロールバックで後片付け）
import { and, asc, eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import type { Db } from "@/platform/db/client";
import {
  inventoryBalances,
  purchaseDocuments,
  purchaseDocumentVersions,
  purchaseLineAuxiliaries,
  purchaseLines,
  roundingRules,
  settlementUnits,
} from "@/platform/db/schema";
import { CONFLICT_MESSAGE, NOT_FOUND_MESSAGE } from "@/platform/errors";
import {
  lineForm,
  purchaseForm,
  seedAuxiliaryType,
  seedCategory,
  seedPartner,
  USER,
} from "@/testing/purchase-fixtures";
import { withRollback } from "@/testing/with-rollback";

import { QUANTITY_MESSAGE } from "../rules/purchase-input";
import { PurchaseSnapshot } from "../rules/version-snapshot";
import { deletePurchase } from "./delete-purchase";
import { savePurchase } from "./save-purchase";

const doc = async (db: Db, id: string) =>
  (await db.select().from(purchaseDocuments).where(eq(purchaseDocuments.id, id)))[0];
const linesOf = (db: Db, id: string) =>
  db.select().from(purchaseLines).where(eq(purchaseLines.documentId, id)).orderBy(asc(purchaseLines.lineNo));
const versionsOf = (db: Db, id: string) =>
  db
    .select()
    .from(purchaseDocumentVersions)
    .where(eq(purchaseDocumentVersions.documentId, id))
    .orderBy(asc(purchaseDocumentVersions.version));
const stock = async (db: Db, specId: string) =>
  (await db.select().from(inventoryBalances).where(eq(inventoryBalances.specId, specId)))[0]?.quantity ?? null;

async function setup(db: Db, category: Parameters<typeof seedCategory>[1] = {}) {
  const c = await seedCategory(db, category);
  const partnerId = await seedPartner(db);
  // 仕入日（2090-01-15）以前で最新は切り上げ。2090-03-01 の四捨五入はまだ効かない
  await db.insert(roundingRules).values([
    { target: "payable", method: "ceiling", effectiveFrom: "2090-01-01" },
    { target: "payable", method: "round_half_up", effectiveFrom: "2090-03-01" },
  ]);
  return { ...c, partnerId };
}

describe("savePurchase", () => {
  it("新規: 番号・版・明細の仕入先・端数・金額・在庫", () =>
    withRollback(async (db) => {
      const s = await setup(db);
      const r = await savePurchase(
        USER,
        purchaseForm({ ...s, lines: [lineForm({ specId: s.specId, quantity: "1.5", unitPrice: "3" })] }),
        db,
      );
      expect(r.documentNumber).toBe("P-209001-001");
      const d = await doc(db, r.id);
      expect(d).toMatchObject({
        kind: "purchase",
        documentNumber: "P-209001-001",
        partnerId: s.partnerId,
        roundingMethod: "ceiling",
        invoiceRegistrationConfirmed: false,
        version: 1,
      });
      const [l] = await linesOf(db, r.id);
      expect(l).toMatchObject({ lineNo: 1, partnerId: s.partnerId, lineAmount: 5 });
      expect(Number(l.inboundQuantity)).toBe(1.5);
      expect(Number(await stock(db, s.specId))).toBe(1.5);
      const vs = await versionsOf(db, r.id);
      expect(vs.map((v) => [v.version, v.change])).toEqual([[1, "created"]]);
      const snap = PurchaseSnapshot.parse(vs[0].snapshot);
      expect(snap).toMatchObject({ documentNumber: "P-209001-001", roundingMethod: "ceiling", voidedAt: null });
      expect(snap.lines[0]).toMatchObject({ lineAmount: 5, partnerId: s.partnerId });
    }));

  it("編集: 版が上がり、古い版は競合、同じ月は番号そのまま、別の月は確認のうえ振り直し、端数は変わらない", () =>
    withRollback(async (db) => {
      const s = await setup(db);
      const lines = [lineForm({ specId: s.specId, quantity: "1.5", unitPrice: "3" })];
      const { id } = await savePurchase(USER, purchaseForm({ ...s, lines }), db);
      const lineId = (await linesOf(db, id))[0].id;
      const edit = (version: number, purchaseDate: string, renumberConfirmed = false) =>
        savePurchase(
          USER,
          purchaseForm({
            ...s,
            id,
            version,
            purchaseDate,
            renumberConfirmed,
            lines: [lineForm({ id: lineId, specId: s.specId, quantity: "1.5", unitPrice: "3" })],
          }),
          db,
        );

      expect((await edit(1, "2090-01-20")).documentNumber).toBe("P-209001-001");
      await expect(edit(1, "2090-01-21")).rejects.toThrow(CONFLICT_MESSAGE);
      await expect(edit(2, "2090-03-05")).rejects.toThrow("番号の付け直しの確認が要ります");
      expect((await doc(db, id)).version).toBe(2);

      expect((await edit(2, "2090-03-05", true)).documentNumber).toBe("P-209003-001");
      const d = await doc(db, id);
      expect(d).toMatchObject({ version: 3, purchaseDate: "2090-03-05", roundingMethod: "ceiling" });
      expect((await linesOf(db, id))[0].lineAmount).toBe(5);
      expect((await versionsOf(db, id)).map((v) => v.change)).toEqual(["created", "updated", "updated"]);
    }));

  it("明細を消す・足す・並べ替えると line_no が 1 から振り直され、他の仕入の明細 id は拒む", () =>
    withRollback(async (db) => {
      const s = await setup(db);
      const { id } = await savePurchase(
        USER,
        purchaseForm({ ...s, lines: ["1", "2", "3"].map((q) => lineForm({ specId: s.specId, quantity: q })) }),
        db,
      );
      const [a, , c] = await linesOf(db, id);
      await savePurchase(
        USER,
        purchaseForm({
          ...s,
          id,
          version: 1,
          lines: [
            lineForm({ id: c.id, specId: s.specId, quantity: "3" }),
            lineForm({ specId: s.specId, quantity: "4" }),
            lineForm({ id: a.id, specId: s.specId, quantity: "1" }),
          ],
        }),
        db,
      );
      const after = await linesOf(db, id);
      expect(after.map((l) => [l.lineNo, Number(l.quantity)])).toEqual([
        [1, 3],
        [2, 4],
        [3, 1],
      ]);
      expect(after[0].id).toBe(c.id);
      expect(after[2].id).toBe(a.id);

      const other = await savePurchase(USER, purchaseForm({ ...s, lines: [lineForm({ specId: s.specId })] }), db);
      const otherLine = (await linesOf(db, other.id))[0].id;
      await expect(
        savePurchase(
          USER,
          purchaseForm({ ...s, id, version: 2, lines: [lineForm({ id: otherLine, specId: s.specId })] }),
          db,
        ),
      ).rejects.toThrow(NOT_FOUND_MESSAGE);
      expect((await linesOf(db, id)).length).toBe(3);
    }));

  it("新しい明細の品目は一覧の区分のものだけ", () =>
    withRollback(async (db) => {
      const s = await setup(db);
      const other = await seedCategory(db);
      await expect(
        savePurchase(USER, purchaseForm({ ...s, lines: [lineForm({ specId: other.specId })] }), db),
      ).rejects.toThrow(NOT_FOUND_MESSAGE);
    }));

  it("重量清算で清算重量が空なら数量・金額は NULL、在庫には入庫数量", () =>
    withRollback(async (db) => {
      const s = await setup(db, { pricingMode: "weight_settlement" });
      const { id } = await savePurchase(
        USER,
        purchaseForm({
          ...s,
          lines: [
            lineForm({ specId: s.specId, pricingMode: "weight_settlement", quantity: "", grossQuantity: "12.5" }),
          ],
        }),
        db,
      );
      const [l] = await linesOf(db, id);
      expect(l.quantity).toBeNull();
      expect(l.lineAmount).toBeNull();
      expect(Number(l.grossQuantity)).toBe(12.5);
      expect(Number(l.inboundQuantity)).toBe(12.5);
      expect(Number(await stock(db, s.specId))).toBe(12.5);
    }));

  it("数量の検査は DB の区分の値で行う（入力の計算方式を信じない）", () =>
    withRollback(async (db) => {
      const s = await setup(db); // 標準
      await expect(
        savePurchase(
          USER,
          purchaseForm({
            ...s,
            lines: [lineForm({ specId: s.specId, pricingMode: "weight_settlement", quantity: "", grossQuantity: "5" })],
          }),
          db,
        ),
      ).rejects.toThrow(QUANTITY_MESSAGE);
    }));

  it("付帯は名前と単位を写す", () =>
    withRollback(async (db) => {
      const s = await setup(db, { allowsAuxiliaryQuantity: true });
      const aux = await seedAuxiliaryType(db, s.categoryId, "コンテナ", "個");
      const { id } = await savePurchase(
        USER,
        purchaseForm({
          ...s,
          lines: [lineForm({ specId: s.specId, auxiliaries: [{ typeId: aux.id, quantity: "3" }] })],
        }),
        db,
      );
      const [l] = await linesOf(db, id);
      const [a] = await db.select().from(purchaseLineAuxiliaries).where(eq(purchaseLineAuxiliaries.lineId, l.id));
      expect(a).toMatchObject({ auxiliaryQuantityTypeId: aux.id, name: "コンテナ" });
      expect(a.unitName).toMatch(/^個-/);
      expect(Number(a.quantity)).toBe(3);
      const snap = PurchaseSnapshot.parse((await versionsOf(db, id))[0].snapshot);
      expect(snap.lines[0].auxiliaries[0]).toMatchObject({ name: "コンテナ", quantity: "3.0000" });
    }));

  it("支払に入っている仕入・取り消した仕入は保存を拒み、何も変わらない", () =>
    withRollback(async (db) => {
      const s = await setup(db);
      const lines = [lineForm({ specId: s.specId })];
      const { id } = await savePurchase(USER, purchaseForm({ ...s, lines }), db);
      const [u] = await db
        .insert(settlementUnits)
        .values({
          side: "payable",
          unitNumber: "S-T-001",
          partnerId: s.partnerId,
          name: "支払T",
          issueDate: "2090-01-31",
        })
        .returning({ id: settlementUnits.id });
      await db.update(purchaseDocuments).set({ settlementUnitId: u.id }).where(eq(purchaseDocuments.id, id));
      await expect(savePurchase(USER, purchaseForm({ ...s, id, version: 1, memo: "x", lines }), db)).rejects.toThrow(
        "支払 S-T-001 に入っているため、支払の画面ができるまで直せません。",
      );
      expect(await doc(db, id)).toMatchObject({ version: 1, memo: null });

      await db.update(purchaseDocuments).set({ settlementUnitId: null }).where(eq(purchaseDocuments.id, id));
      await deletePurchase(USER, { id, version: 1 }, db);
      await expect(savePurchase(USER, purchaseForm({ ...s, id, version: 2, lines }), db)).rejects.toThrow(
        "この仕入は削除されています。",
      );
      expect((await doc(db, id)).version).toBe(2);
      expect(
        await db
          .select()
          .from(purchaseDocumentVersions)
          .where(and(eq(purchaseDocumentVersions.documentId, id), eq(purchaseDocumentVersions.version, 3))),
      ).toEqual([]);
    }));
});
