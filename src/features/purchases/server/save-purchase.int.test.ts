// 責務: 仕入の保存（採番・端数・明細・付帯・版・拒む場合）を実 Postgres で確かめる（ロールバックで後片付け）
import { and, asc, eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import type { Db } from "@/platform/db/client";
import {
  auxiliaryQuantityTypes,
  carryovers,
  inventoryBalances,
  itemCategories,
  items,
  partners,
  purchaseDocuments,
  purchaseDocumentVersions,
  purchaseDrafts,
  purchaseLineAuxiliaries,
  purchaseLines,
  roundingRules,
  settlementUnitVersions,
  settlementUnits,
  specs,
  taxCategories,
} from "@/platform/db/schema";
import { CONFLICT_MESSAGE, NOT_FOUND_MESSAGE } from "@/platform/errors";
import {
  draftForm,
  lineForm,
  purchaseForm,
  seedAuxiliaryType,
  seedCategory,
  seedPartner,
  seedSpec,
  USER,
} from "@/testing/purchase-fixtures";
import { seedCash, settlementForm, STANDARD } from "@/testing/settlement-fixtures";
import { withRollback } from "@/testing/with-rollback";
import { getSettlementForm, saveSettlementUnit, setDeliveryStatus } from "@/features/settlements";

import { AMOUNT_TOO_LARGE_MESSAGE } from "@/core/document-amounts";
import { DRAFT_COMPLETED_MESSAGE } from "../rules/purchase-draft";
import { QUANTITY_MESSAGE } from "../rules/purchase-input";
import { PurchaseSnapshot } from "../rules/version-snapshot";
import { deletePurchase } from "./delete-purchase";
import { getPurchaseDraft, listPurchaseDrafts, savePurchaseDraft } from "./purchase-drafts";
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
const unitOf = async (db: Db, id: string) =>
  (await db.select().from(settlementUnits).where(eq(settlementUnits.id, id)))[0];
const unitVersionsOf = (db: Db, id: string) =>
  db
    .select()
    .from(settlementUnitVersions)
    .where(eq(settlementUnitVersions.unitId, id))
    .orderBy(asc(settlementUnitVersions.version));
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

  it("重量清算で清算重量が空なら数量・金額は NULL、在庫には総重量", () =>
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
      expect(Number(await stock(db, s.specId))).toBe(12.5);
    }));

  it("重量清算で清算重量 0 は空と同じ未確定（数量・金額は NULL）", () =>
    withRollback(async (db) => {
      const s = await setup(db, { pricingMode: "weight_settlement" });
      const { id } = await savePurchase(
        USER,
        purchaseForm({
          ...s,
          lines: [
            lineForm({ specId: s.specId, pricingMode: "weight_settlement", quantity: "0", grossQuantity: "12.5" }),
          ],
        }),
        db,
      );
      const [l] = await linesOf(db, id);
      expect(l.quantity).toBeNull();
      expect(l.lineAmount).toBeNull();
    }));

  it("明細金額が円の整数（int32）を越えると入力の誤りで拒み、何も書かない", () =>
    withRollback(async (db) => {
      const s = await setup(db);
      await expect(
        savePurchase(
          USER,
          purchaseForm({ ...s, lines: [lineForm({ specId: s.specId, quantity: "3000000", unitPrice: "1000" })] }),
          db,
        ),
      ).rejects.toThrow(AMOUNT_TOO_LARGE_MESSAGE);
      expect(await db.select().from(purchaseDocuments).where(eq(purchaseDocuments.partnerId, s.partnerId))).toEqual([]);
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

  it("支払に入った仕入の保存は通り、同じトランザクションで支払を締め直す（交付済は再交付必要、取引先を変えても外れない）", () =>
    withRollback(async (db) => {
      const s = await setup(db);
      const line = (unitPrice: string) =>
        lineForm({ specId: s.specId, quantity: "10", unitPrice, taxCategoryId: STANDARD });
      const { id } = await savePurchase(USER, purchaseForm({ ...s, lines: [line("100")] }), db);
      const u = await saveSettlementUnit(
        USER,
        settlementForm({ side: "payable", partnerId: s.partnerId, documentIds: [id], issueDate: "2090-01-31" }),
        db,
      );
      expect((await unitOf(db, u.id)).clearingAmount).toBe(1100);
      await setDeliveryStatus(USER, { id: u.id, version: 1, to: "delivered" }, db);

      const other = await seedPartner(db);
      await savePurchase(USER, purchaseForm({ ...s, id, version: 1, partnerId: other, lines: [line("120")] }), db);
      expect(await unitOf(db, u.id)).toMatchObject({
        clearingAmount: 1320,
        version: 3,
        deliveryStatus: "needs_redelivery",
      });
      expect((await unitVersionsOf(db, u.id)).map((v) => [v.version, v.change])).toEqual([
        [1, "created"],
        [2, "updated"],
        [3, "reclosed"],
      ]);
      expect(await doc(db, id)).toMatchObject({ version: 2, settlementUnitId: u.id, partnerId: other });
    }));

  it("出金のある支払に入った仕入を減額すると、外した超過を返す（支払に入っていなければ null）", () =>
    withRollback(async (db) => {
      const s = await setup(db);
      const line = (quantity: string) =>
        lineForm({ specId: s.specId, quantity, unitPrice: "100", taxCategoryId: STANDARD });
      const created = await savePurchase(USER, purchaseForm({ ...s, lines: [line("10")] }), db);
      expect(created.overpay).toBeNull();
      const u = await saveSettlementUnit(
        USER,
        settlementForm({ side: "payable", partnerId: s.partnerId, documentIds: [created.id], issueDate: "2090-01-31" }),
        db,
      );
      await seedCash(db, {
        side: "payable",
        partnerId: s.partnerId,
        amount: 1100,
        entryDate: "2090-02-01",
        unitId: u.id,
      });
      const r = await savePurchase(USER, purchaseForm({ ...s, id: created.id, version: 1, lines: [line("5")] }), db);
      expect(r.overpay).toEqual({ side: "payable", partnerId: s.partnerId, amount: 550, balance: 550 });
    }));

  it("伝票からの締め直しの後で、支払の詳細を開いたときの版のまま保存すると衝突する", () =>
    withRollback(async (db) => {
      const s = await setup(db);
      const line = (unitPrice: string) =>
        lineForm({ specId: s.specId, quantity: "10", unitPrice, taxCategoryId: STANDARD });
      const { id } = await savePurchase(USER, purchaseForm({ ...s, lines: [line("100")] }), db);
      const form = (unitId: string | null, version: number | null) =>
        settlementForm({
          side: "payable",
          partnerId: s.partnerId,
          documentIds: [id],
          issueDate: "2090-01-31",
          id: unitId,
          version,
        });
      const u = await saveSettlementUnit(USER, form(null, null), db);
      const opened = (await getSettlementForm("payable", u.id, db))!.unit!.version;

      await savePurchase(USER, purchaseForm({ ...s, id, version: 1, lines: [line("120")] }), db);
      expect((await unitOf(db, u.id)).version).toBe(opened + 1);
      expect((await unitVersionsOf(db, u.id)).at(-1)?.change).toBe("reclosed");

      await expect(saveSettlementUnit(USER, form(u.id, opened), db)).rejects.toThrow(CONFLICT_MESSAGE);
      expect((await unitOf(db, u.id)).version).toBe(opened + 1);
    }));

  it("繰越のある支払に入った仕入は保存を拒み、仕入も支払も変わらない（清算 3 からは充当だけなら止めない）", () =>
    withRollback(async (db) => {
      const s = await setup(db);
      const lines = [lineForm({ specId: s.specId, taxCategoryId: STANDARD })];
      const { id } = await savePurchase(USER, purchaseForm({ ...s, lines }), db);
      const u = await saveSettlementUnit(
        USER,
        settlementForm({ side: "payable", partnerId: s.partnerId, documentIds: [id], issueDate: "2090-01-31" }),
        db,
      );
      const other = await saveSettlementUnit(
        USER,
        settlementForm({ side: "payable", partnerId: s.partnerId, issueDate: "2090-01-31" }),
        db,
      );
      await db.insert(carryovers).values({
        partnerId: s.partnerId,
        side: "payable",
        fromUnitId: other.id,
        toUnitId: u.id,
        amount: 100,
        carryoverDate: "2090-02-01",
      });
      const before = await unitOf(db, u.id);
      await expect(savePurchase(USER, purchaseForm({ ...s, id, version: 1, memo: "x", lines }), db)).rejects.toThrow(
        "相殺・繰越のある支払は、まだ直せません。",
      );
      expect(await doc(db, id)).toMatchObject({ version: 1, memo: null });
      expect(await versionsOf(db, id)).toHaveLength(1);
      expect(await unitOf(db, u.id)).toEqual(before);
    }));

  it("取り消した仕入は保存を拒み、何も変わらない", () =>
    withRollback(async (db) => {
      const s = await setup(db);
      const lines = [lineForm({ specId: s.specId })];
      const { id } = await savePurchase(USER, purchaseForm({ ...s, lines }), db);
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

describe("savePurchase の入力を信じない検査（書く前に拒む）", () => {
  const rejected = (p: Promise<unknown>) => expect(p).rejects.toThrow(NOT_FOUND_MESSAGE);

  it("一覧の区分: 新規は停止・調整項目の区分を拒み、既存はその区分の明細が無ければ拒む", () =>
    withRollback(async (db) => {
      const s = await setup(db);
      const stopped = await seedCategory(db, { isSuspended: true });
      const adj = await seedCategory(db, { allowsSettlementAdjustment: true, tracksInventory: false });
      for (const c of [stopped, adj])
        await rejected(
          savePurchase(
            USER,
            purchaseForm({ ...c, partnerId: s.partnerId, lines: [lineForm({ specId: c.specId })] }),
            db,
          ),
        );

      const { id } = await savePurchase(USER, purchaseForm({ ...s, lines: [lineForm({ specId: s.specId })] }), db);
      const lineId = (await linesOf(db, id))[0].id;
      const other = await seedCategory(db);
      await rejected(
        savePurchase(
          USER,
          purchaseForm({
            ...s,
            categoryId: other.categoryId,
            id,
            version: 1,
            lines: [lineForm({ id: lineId, specId: s.specId })],
          }),
          db,
        ),
      );
      expect((await doc(db, id)).version).toBe(1);
    }));

  it("自社・存在しない税率区分・重複した明細 id・別の区分の付帯は拒む", () =>
    withRollback(async (db) => {
      const s = await setup(db, { allowsAuxiliaryQuantity: true });
      const [sys] = await db
        .insert(partners)
        .values({ name: "テスト自社", isSystemCompany: true })
        .onConflictDoNothing()
        .returning({ id: partners.id });
      const sysId =
        sys?.id ??
        (await db.select({ id: partners.id }).from(partners).where(eq(partners.isSystemCompany, true)))[0].id;
      await db.update(partners).set({ isSupplier: true }).where(eq(partners.id, sysId));
      await rejected(
        savePurchase(USER, purchaseForm({ ...s, partnerId: sysId, lines: [lineForm({ specId: s.specId })] }), db),
      );

      await rejected(
        savePurchase(
          USER,
          purchaseForm({ ...s, lines: [lineForm({ specId: s.specId, taxCategoryId: crypto.randomUUID() })] }),
          db,
        ),
      );

      const other = await seedCategory(db, { allowsAuxiliaryQuantity: true });
      const otherAux = await seedAuxiliaryType(db, other.categoryId, "箱", "個");
      await rejected(
        savePurchase(
          USER,
          purchaseForm({
            ...s,
            lines: [lineForm({ specId: s.specId, auxiliaries: [{ typeId: otherAux.id, quantity: "1" }] })],
          }),
          db,
        ),
      );

      const { id } = await savePurchase(USER, purchaseForm({ ...s, lines: [lineForm({ specId: s.specId })] }), db);
      const lineId = (await linesOf(db, id))[0].id;
      await rejected(
        savePurchase(
          USER,
          purchaseForm({
            ...s,
            id,
            version: 1,
            lines: [lineForm({ id: lineId, specId: s.specId }), lineForm({ id: lineId, specId: s.specId })],
          }),
          db,
        ),
      );
      expect((await linesOf(db, id)).length).toBe(1);
    }));

  it("仕入先でなくなった取引先は、今の仕入の仕入先なら通し、新しく選べば拒む", () =>
    withRollback(async (db) => {
      const s = await setup(db);
      const lines = [lineForm({ specId: s.specId })];
      const { id } = await savePurchase(USER, purchaseForm({ ...s, lines }), db);
      await db.update(partners).set({ isCustomer: true, isSupplier: false }).where(eq(partners.id, s.partnerId));
      const lineId = (await linesOf(db, id))[0].id;
      await savePurchase(
        USER,
        purchaseForm({ ...s, id, version: 1, lines: [lineForm({ id: lineId, specId: s.specId })] }),
        db,
      );
      expect((await doc(db, id)).version).toBe(2);
      await rejected(savePurchase(USER, purchaseForm({ ...s, lines }), db));
    }));

  it("画面が出さない規格（規格を使わない区分の表の規格・使う区分の裏の規格）は拒み、保存済みのものは通す", () =>
    withRollback(async (db) => {
      const s = await setup(db, { usesSpecs: true });
      const [{ itemId }] = await db.select({ itemId: specs.itemId }).from(specs).where(eq(specs.id, s.specId));
      const [named] = await db.insert(specs).values({ itemId, name: "L", isBase: false }).returning({ id: specs.id });
      // 規格を使う区分の裏の規格
      await rejected(savePurchase(USER, purchaseForm({ ...s, lines: [lineForm({ specId: s.specId })] }), db));
      const { id } = await savePurchase(USER, purchaseForm({ ...s, lines: [lineForm({ specId: named.id })] }), db);
      const lineId = (await linesOf(db, id))[0].id;

      await db.update(itemCategories).set({ usesSpecs: false }).where(eq(itemCategories.id, s.categoryId));
      await savePurchase(
        USER,
        purchaseForm({ ...s, id, version: 1, lines: [lineForm({ id: lineId, specId: named.id })] }),
        db,
      );
      expect((await doc(db, id)).version).toBe(2);
      // 規格を使わない区分の表の規格
      await rejected(savePurchase(USER, purchaseForm({ ...s, lines: [lineForm({ specId: named.id })] }), db));
    }));

  it("付帯を使わない区分の付帯と、1 明細で重複した付帯の種類は拒む", () =>
    withRollback(async (db) => {
      const s = await setup(db, { allowsAuxiliaryQuantity: true });
      const aux = await seedAuxiliaryType(db, s.categoryId, "コンテナ", "個");
      const twice = [
        { typeId: aux.id, quantity: "1" },
        { typeId: aux.id, quantity: "2" },
      ];
      await rejected(
        savePurchase(USER, purchaseForm({ ...s, lines: [lineForm({ specId: s.specId, auxiliaries: twice })] }), db),
      );
      await db
        .update(itemCategories)
        .set({ allowsAuxiliaryQuantity: false })
        .where(eq(itemCategories.id, s.categoryId));
      await rejected(
        savePurchase(
          USER,
          purchaseForm({ ...s, lines: [lineForm({ specId: s.specId, auxiliaries: [twice[0]] })] }),
          db,
        ),
      );
      expect(await db.select().from(purchaseDocuments).where(eq(purchaseDocuments.partnerId, s.partnerId))).toEqual([]);
    }));

  it("区分の付帯を後からオフにしても、保存済みの付帯の種類は通して残す", () =>
    withRollback(async (db) => {
      const s = await setup(db, { allowsAuxiliaryQuantity: true });
      const aux = await seedAuxiliaryType(db, s.categoryId, "コンテナ", "個");
      const auxiliaries = [{ typeId: aux.id, quantity: "3" }];
      const { id } = await savePurchase(
        USER,
        purchaseForm({ ...s, lines: [lineForm({ specId: s.specId, auxiliaries })] }),
        db,
      );
      const [{ id: lineId }] = await linesOf(db, id);
      await db
        .update(itemCategories)
        .set({ allowsAuxiliaryQuantity: false })
        .where(eq(itemCategories.id, s.categoryId));
      await savePurchase(
        USER,
        purchaseForm({ ...s, id, version: 1, lines: [lineForm({ id: lineId, specId: s.specId, auxiliaries })] }),
        db,
      );
      const [l] = await linesOf(db, id);
      const kept = await db.select().from(purchaseLineAuxiliaries).where(eq(purchaseLineAuxiliaries.lineId, l.id));
      expect(kept.map((a) => [a.auxiliaryQuantityTypeId, Number(a.quantity)])).toEqual([[aux.id, 3]]);
    }));

  it("停止中の仕入先・規格・品目・税率区分・付帯は新しく選べば拒み、保存済みのものは通す", () =>
    withRollback(async (db) => {
      const s = await setup(db, { allowsAuxiliaryQuantity: true });
      const specB = await seedSpec(db, s.categoryId, s.unitId);
      const aux = await seedAuxiliaryType(db, s.categoryId, "コンテナ", "個");
      const [tax] = await db
        .insert(taxCategories)
        .values({ name: `税T-${crypto.randomUUID().slice(0, 8)}` })
        .returning({ id: taxCategories.id });
      const stored = (o: { id?: string | null; specId?: string } = {}) =>
        lineForm({ specId: s.specId, taxCategoryId: tax.id, auxiliaries: [{ typeId: aux.id, quantity: "1" }], ...o });
      const { id } = await savePurchase(USER, purchaseForm({ ...s, lines: [stored()] }), db);
      const lineId = (await linesOf(db, id))[0].id;

      await db.update(partners).set({ isSuspended: true }).where(eq(partners.id, s.partnerId));
      await db.update(specs).set({ isSuspended: true }).where(eq(specs.id, s.specId));
      await db.update(taxCategories).set({ isSuspended: true }).where(eq(taxCategories.id, tax.id));
      await db.update(auxiliaryQuantityTypes).set({ isSuspended: true }).where(eq(auxiliaryQuantityTypes.id, aux.id));

      // 保存済みのものは通る
      await savePurchase(USER, purchaseForm({ ...s, id, version: 1, lines: [stored({ id: lineId })] }), db);
      expect((await doc(db, id)).version).toBe(2);

      // 新規ではどれも拒む
      const fresh = await seedPartner(db);
      await rejected(
        savePurchase(USER, purchaseForm({ ...s, partnerId: s.partnerId, lines: [lineForm({ specId: specB })] }), db),
      );
      await rejected(
        savePurchase(USER, purchaseForm({ ...s, partnerId: fresh, lines: [lineForm({ specId: s.specId })] }), db),
      );
      await rejected(
        savePurchase(
          USER,
          purchaseForm({ ...s, partnerId: fresh, lines: [lineForm({ specId: specB, taxCategoryId: tax.id })] }),
          db,
        ),
      );
      await rejected(
        savePurchase(
          USER,
          purchaseForm({
            ...s,
            partnerId: fresh,
            lines: [lineForm({ specId: specB, auxiliaries: [{ typeId: aux.id, quantity: "1" }] })],
          }),
          db,
        ),
      );
      // 品目の停止も規格の停止と同じ
      const [b] = await db.select({ itemId: specs.itemId }).from(specs).where(eq(specs.id, specB));
      await db.update(items).set({ isSuspended: true }).where(eq(items.id, b.itemId));
      await rejected(
        savePurchase(USER, purchaseForm({ ...s, partnerId: fresh, lines: [lineForm({ specId: specB })] }), db),
      );
      // 区分を停止すると、既存の仕入の新しい明細にも選べない（品目の停止は戻す）
      await db.update(items).set({ isSuspended: false }).where(eq(items.id, b.itemId));
      await db.update(itemCategories).set({ isSuspended: true }).where(eq(itemCategories.id, s.categoryId));
      await rejected(
        savePurchase(
          USER,
          purchaseForm({ ...s, id, version: 2, lines: [stored({ id: lineId }), lineForm({ specId: specB })] }),
          db,
        ),
      );
      expect((await doc(db, id)).version).toBe(2);
    }));
});

describe("savePurchase（下書きを仕上げる）", () => {
  it("draftId つきで savePurchase すると仕入ができ、下書きは仕上げ済みで一覧から消える。同じ下書きで 2 回目は DRAFT_COMPLETED_MESSAGE で、仕入は 1 つ", () =>
    withRollback(async (db) => {
      const s = await setup(db);
      const { id: draftId } = await savePurchaseDraft(
        USER,
        draftForm({ categoryId: s.categoryId, partnerId: s.partnerId, quantity: "10" }),
        db,
      );
      const input = purchaseForm({ ...s, draftId, lines: [lineForm({ specId: s.specId })] });
      const r = await savePurchase(USER, input, db);

      const [d] = await db.select().from(purchaseDrafts).where(eq(purchaseDrafts.id, draftId));
      expect(d.completedPurchaseId).toBe(r.id);
      expect(d.completedAt).not.toBeNull();
      expect((await listPurchaseDrafts(db)).map((x) => x.id)).not.toContain(draftId);
      expect(await getPurchaseDraft(draftId, db)).toMatchObject({ completed: true });

      await expect(savePurchase(USER, input, db)).rejects.toThrow(DRAFT_COMPLETED_MESSAGE);
      await expect(savePurchaseDraft(USER, draftForm({ id: draftId, categoryId: s.categoryId }), db)).rejects.toThrow(
        DRAFT_COMPLETED_MESSAGE,
      );
      const made = await db
        .select({ id: purchaseLines.documentId })
        .from(purchaseLines)
        .where(eq(purchaseLines.specId, s.specId));
      expect(made).toEqual([{ id: r.id }]);
    }));

  it("消えた下書き・別の区分の下書き・既存の仕入には使えない", () =>
    withRollback(async (db) => {
      const s = await setup(db);
      const other = await seedCategory(db);
      const save = (draftId: string, o: { id?: string; version?: number } = {}) =>
        savePurchase(USER, purchaseForm({ ...s, ...o, draftId, lines: [lineForm({ specId: s.specId })] }), db);

      await expect(save(crypto.randomUUID())).rejects.toThrow(DRAFT_COMPLETED_MESSAGE);
      const { id: otherDraft } = await savePurchaseDraft(USER, draftForm({ categoryId: other.categoryId }), db);
      await expect(save(otherDraft)).rejects.toThrow(NOT_FOUND_MESSAGE);
      const { id: draftId } = await savePurchaseDraft(USER, draftForm({ categoryId: s.categoryId }), db);
      const existing = await savePurchase(USER, purchaseForm({ ...s, lines: [lineForm({ specId: s.specId })] }), db);
      await expect(save(draftId, { id: existing.id, version: 1 })).rejects.toThrow(NOT_FOUND_MESSAGE);
      expect(await getPurchaseDraft(draftId, db)).toMatchObject({ completed: false });
    }));
});
