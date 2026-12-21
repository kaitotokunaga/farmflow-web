// 責務: 印刷内容調整の保存（savePrintLayout）の結合テスト（印刷 B 設計 §4）。日付は 2093 年
import { asc, eq } from "drizzle-orm";
import { describe, expect, test } from "vitest";

import type { Db } from "@/platform/db/client";
import { items, salesLines, settlementUnitVersions, settlementUnits, specs } from "@/platform/db/schema";
import { CONFLICT_MESSAGE, NOT_FOUND_MESSAGE } from "@/platform/errors";
import { insertSale, seedCategory, seedPartner, USER } from "@/testing/purchase-fixtures";
import { seedCash, seedPurchase, settlementForm } from "@/testing/settlement-fixtures";
import { runInTransaction } from "@/platform/tx/run-in-transaction";
import { withRollback } from "@/testing/with-rollback";

import { MERGE_NEEDS_TWO } from "../rules/print-layout";
import type { PrintLayout } from "../rules/version-snapshot";
import { settlementVersionSnapshot } from "../rules/version-snapshot";
import { closeSettlementUnit } from "./close-settlement-unit";
import { saveSettlementUnit } from "./save-settlement-unit";
import { savePrintLayout } from "./save-print-layout";
import { setDeliveryStatus } from "./set-delivery-status";
import { voidSettlementUnit } from "./void-settlement-unit";

const unitRow = async (db: Db, id: string) =>
  (await db.select().from(settlementUnits).where(eq(settlementUnits.id, id)))[0];
const versions = (db: Db, id: string) =>
  db
    .select()
    .from(settlementUnitVersions)
    .where(eq(settlementUnitVersions.unitId, id))
    .orderBy(asc(settlementUnitVersions.version));

/** 請求 1 件（販売 1 件・同じ規格の明細 3 つ） */
async function setup(db: Db) {
  const c = await seedCategory(db);
  const customerId = await seedPartner(db, { isSupplier: false, isCustomer: true });
  const sale = async () => {
    const lineIds = await insertSale(
      db,
      { documentNumber: `S-${crypto.randomUUID().slice(0, 8)}`, salesDate: "2093-01-10", customerId },
      [
        { specId: c.specId, sourcePartnerId: null, quantity: "10", unitPrice: "150" },
        { specId: c.specId, sourcePartnerId: null, quantity: "5", unitPrice: "200" },
        { specId: c.specId, sourcePartnerId: null, quantity: "1", unitPrice: "100" },
      ],
    );
    const [{ documentId }] = await db
      .select({ documentId: salesLines.documentId })
      .from(salesLines)
      .where(eq(salesLines.id, lineIds[0]));
    return { documentId, lineIds };
  };
  const s = await sale();
  const r = await saveSettlementUnit(
    USER,
    settlementForm({ side: "receivable", partnerId: customerId, documentIds: [s.documentId] }),
    db,
  );
  return { c, customerId, sale: s, unitId: r.id, newSale: sale };
}

type Setup = Awaited<ReturnType<typeof setup>>;
type Group = PrintLayout["mergeGroups"][number];
type Member = Group["members"][number];

const member = (s: Setup, lineId: string, documentId = s.sale.documentId): Member => ({
  documentId,
  lineId,
  specId: s.c.specId,
  sourcePartnerId: null,
});

const group = (s: Setup, members: Member[], o: Partial<Group> = {}): Group => ({
  id: crypto.randomUUID(),
  sortOrder: 0,
  displayDate: "2093-01-10",
  displayItemId: null,
  displayPartnerId: null,
  memo: null,
  showSpec: false,
  members,
  ...o,
});

const layoutOf = (...mergeGroups: Group[]): PrintLayout => ({ mergeGroups, lineSpecs: [] });

describe("savePrintLayout", () => {
  test("版が 1 つ増え種別は print_layout_updated。最新の版の行はマージの 1 行でメンバーの行は無い。金額の列・充当は変わらない", async () => {
    await withRollback(async (db) => {
      const s = await setup(db);
      await seedCash(db, {
        side: "receivable",
        partnerId: s.customerId,
        amount: 500,
        entryDate: "2093-02-01",
        unitId: s.unitId,
      });
      // 直に入れた充当を列に反映する
      await runInTransaction(db, USER, (tx) => closeSettlementUnit(tx, s.unitId, "reclosed"));
      const before = await unitRow(db, s.unitId);
      const layout = layoutOf(group(s, [member(s, s.sale.lineIds[0]), member(s, s.sale.lineIds[1])]));
      expect(await savePrintLayout(USER, { id: s.unitId, version: before.version, layout }, db)).toEqual({
        version: before.version + 1,
      });
      const after = await unitRow(db, s.unitId);
      const pick = (u: typeof before) => ({
        documentsTotal: u.documentsTotal,
        taxTotal: u.taxTotal,
        clearingAmount: u.clearingAmount,
        targetAmount: u.targetAmount,
        allocatedTotal: u.allocatedTotal,
        difference: u.difference,
      });
      expect(pick(after)).toEqual(pick(before));
      expect(after.printLayout).toEqual(layout);
      const v = await versions(db, s.unitId);
      expect(v.at(-1)!.change).toBe("print_layout_updated");
      const lines = settlementVersionSnapshot.parse(v.at(-1)!.snapshot).lines!;
      expect(lines.map((l) => l.kind)).toEqual(["merge", "line"]);
      expect(lines[0]).toMatchObject({ amountExcludingTax: 2500 });
    });
  });

  test("交付済の請求は、調整を変えると再交付必要（F-066 (11)）。同じ中身の［完了］は交付済のまま", async () => {
    await withRollback(async (db) => {
      const s = await setup(db);
      await setDeliveryStatus(USER, { id: s.unitId, version: 1, to: "delivered" }, db);
      await savePrintLayout(USER, { id: s.unitId, version: 2, layout: { mergeGroups: [], lineSpecs: [] } }, db);
      expect(await unitRow(db, s.unitId)).toMatchObject({ version: 2, deliveryStatus: "delivered" });
      const layout = layoutOf(group(s, [member(s, s.sale.lineIds[0]), member(s, s.sale.lineIds[1])]));
      await savePrintLayout(USER, { id: s.unitId, version: 2, layout }, db);
      expect(await unitRow(db, s.unitId)).toMatchObject({ version: 3, deliveryStatus: "needs_redelivery" });
    });
  });

  test("未交付の請求は、調整を変えても未交付のまま", async () => {
    await withRollback(async (db) => {
      const s = await setup(db);
      const layout = layoutOf(group(s, [member(s, s.sale.lineIds[0]), member(s, s.sale.lineIds[1])]));
      await savePrintLayout(USER, { id: s.unitId, version: 1, layout }, db);
      expect(await unitRow(db, s.unitId)).toMatchObject({ version: 2, deliveryStatus: "undelivered" });
    });
  });

  test("同じ中身（整える前の形が違っても）は版が増えない", async () => {
    await withRollback(async (db) => {
      const s = await setup(db);
      const g = group(s, [member(s, s.sale.lineIds[0]), member(s, s.sale.lineIds[1])], { memo: "まとめ" });
      await savePrintLayout(USER, { id: s.unitId, version: 1, layout: layoutOf(g) }, db);
      // メンバーの specId が違い、メモに前後の空白があり、規格表示が既定と同じ上書きがある
      const same: PrintLayout = {
        mergeGroups: [
          {
            ...g,
            memo: "  まとめ ",
            members: [{ ...member(s, s.sale.lineIds[0]), specId: crypto.randomUUID() }, member(s, s.sale.lineIds[1])],
          },
        ],
        lineSpecs: [{ documentId: s.sale.documentId, lineId: s.sale.lineIds[2], showSpec: false }],
      };
      expect(await savePrintLayout(USER, { id: s.unitId, version: 2, layout: same }, db)).toEqual({ version: 2 });
      expect((await versions(db, s.unitId)).map((x) => x.version)).toEqual([1, 2]);
    });
  });

  test("画面が送った specId が違っても保存値は明細の値", async () => {
    await withRollback(async (db) => {
      const s = await setup(db);
      const g = group(s, [
        { ...member(s, s.sale.lineIds[0]), specId: crypto.randomUUID(), sourcePartnerId: crypto.randomUUID() },
        member(s, s.sale.lineIds[1]),
      ]);
      await savePrintLayout(USER, { id: s.unitId, version: 1, layout: layoutOf(g) }, db);
      const saved = (await unitRow(db, s.unitId)).printLayout as PrintLayout;
      expect(saved.mergeGroups[0].members[0]).toEqual(member(s, s.sale.lineIds[0]));
    });
  });

  test("別の請求の明細・1 件のグループ・重なるメンバーは拒否", async () => {
    await withRollback(async (db) => {
      const s = await setup(db);
      const other = await s.newSale();
      await saveSettlementUnit(
        USER,
        settlementForm({ side: "receivable", partnerId: s.customerId, documentIds: [other.documentId] }),
        db,
      );
      const save = (layout: PrintLayout) => savePrintLayout(USER, { id: s.unitId, version: 1, layout }, db);
      await expect(
        save(layoutOf(group(s, [member(s, s.sale.lineIds[0]), member(s, other.lineIds[0], other.documentId)]))),
      ).rejects.toMatchObject({ code: "rule_violation", message: "対象取引に無い明細はマージできません。" });
      await expect(save(layoutOf(group(s, [member(s, s.sale.lineIds[0])])))).rejects.toMatchObject({
        code: "rule_violation",
        message: MERGE_NEEDS_TWO,
      });
      await expect(
        save(
          layoutOf(
            group(s, [member(s, s.sale.lineIds[0]), member(s, s.sale.lineIds[1])]),
            group(s, [member(s, s.sale.lineIds[1]), member(s, s.sale.lineIds[2])], { sortOrder: 1 }),
          ),
        ),
      ).rejects.toMatchObject({ code: "rule_violation", message: "同じ明細を2つのマージに入れることはできません。" });
      expect((await unitRow(db, s.unitId)).version).toBe(1);
    });
  });

  test("支払の id は拒否", async () => {
    await withRollback(async (db) => {
      const c = await seedCategory(db);
      const partnerId = await seedPartner(db);
      const p = await seedPurchase(db, c, { partnerId });
      const r = await saveSettlementUnit(USER, settlementForm({ side: "payable", partnerId, documentIds: [p.id] }), db);
      await expect(
        savePrintLayout(USER, { id: r.id, version: 1, layout: { mergeGroups: [], lineSpecs: [] } }, db),
      ).rejects.toThrow(NOT_FOUND_MESSAGE);
    });
  });

  test("古い version は拒否で print_layout が変わらない", async () => {
    await withRollback(async (db) => {
      const s = await setup(db);
      await setDeliveryStatus(USER, { id: s.unitId, version: 1, to: "delivered" }, db);
      const layout = layoutOf(group(s, [member(s, s.sale.lineIds[0]), member(s, s.sale.lineIds[1])]));
      await expect(savePrintLayout(USER, { id: s.unitId, version: 1, layout }, db)).rejects.toThrow(CONFLICT_MESSAGE);
      expect(await unitRow(db, s.unitId)).toMatchObject({
        version: 2,
        printLayout: { mergeGroups: [], lineSpecs: [] },
      });
    });
  });

  test("存在しない表示品目・表示仕入先は拒否。あるものは通る", async () => {
    await withRollback(async (db) => {
      const s = await setup(db);
      const members = [member(s, s.sale.lineIds[0]), member(s, s.sale.lineIds[1])];
      const save = (o: Partial<Group>) =>
        savePrintLayout(USER, { id: s.unitId, version: 1, layout: layoutOf(group(s, members, o)) }, db);
      await expect(save({ displayItemId: crypto.randomUUID() })).rejects.toThrow(NOT_FOUND_MESSAGE);
      await expect(save({ displayPartnerId: crypto.randomUUID() })).rejects.toThrow(NOT_FOUND_MESSAGE);
      const [item] = await db
        .insert(items)
        .values({ categoryId: s.c.categoryId, name: "表示品目T", unitId: s.c.unitId })
        .returning({ id: items.id });
      const partnerId = await seedPartner(db, { name: "表示仕入先T" });
      expect(await save({ displayItemId: item.id, displayPartnerId: partnerId })).toEqual({ version: 2 });
    });
  });

  test("取消済みの請求は拒否", async () => {
    await withRollback(async (db) => {
      const s = await setup(db);
      await voidSettlementUnit(USER, { id: s.unitId, version: 1 }, db);
      const { version } = await unitRow(db, s.unitId);
      const layout = layoutOf(group(s, [member(s, s.sale.lineIds[0]), member(s, s.sale.lineIds[1])]));
      await expect(savePrintLayout(USER, { id: s.unitId, version, layout }, db)).rejects.toThrow(NOT_FOUND_MESSAGE);
    });
  });

  test("販売の明細が消えたメンバーは、保存済みにあれば日付やメモを変えて保存できる。保存済みに無いでたらめな明細は拒否", async () => {
    await withRollback(async (db) => {
      const s = await setup(db);
      const g = group(s, [member(s, s.sale.lineIds[0]), member(s, s.sale.lineIds[1])]);
      await savePrintLayout(USER, { id: s.unitId, version: 1, layout: layoutOf(g) }, db);
      await db.delete(salesLines).where(eq(salesLines.id, s.sale.lineIds[1]));

      const changed = { ...g, displayDate: "2093-01-20", memo: "消えた後" };
      expect(await savePrintLayout(USER, { id: s.unitId, version: 2, layout: layoutOf(changed) }, db)).toEqual({
        version: 3,
      });
      expect((await unitRow(db, s.unitId)).printLayout).toMatchObject({
        mergeGroups: [{ displayDate: "2093-01-20", memo: "消えた後" }],
      });

      const forged = group(s, [member(s, s.sale.lineIds[0]), member(s, crypto.randomUUID())]);
      await expect(
        savePrintLayout(USER, { id: s.unitId, version: 3, layout: layoutOf(forged) }, db),
      ).rejects.toMatchObject({ code: "rule_violation", message: "対象取引に無い明細はマージできません。" });
    });
  });

  test("最新の版の明細: マージ行に表示日付・表示品目・表示仕入先・メモ、規格表示を切った行の名前から規格が消える", async () => {
    await withRollback(async (db) => {
      const c = await seedCategory(db, { usesSpecs: true, printSpecOnDocuments: true });
      const [base] = await db.select({ itemId: specs.itemId }).from(specs).where(eq(specs.id, c.specId));
      const [spec] = await db
        .insert(specs)
        .values({ itemId: base.itemId, name: "2L", isBase: false })
        .returning({ id: specs.id });
      const [item] = await db.select({ name: items.name }).from(items).where(eq(items.id, base.itemId));
      const supplierName = `表示仕入先S-${crypto.randomUUID().slice(0, 8)}`;
      const supplierId = await seedPartner(db, { name: supplierName });
      const customerId = await seedPartner(db, { isSupplier: false, isCustomer: true });
      const lineIds = await insertSale(
        db,
        { documentNumber: `S-${crypto.randomUUID().slice(0, 8)}`, salesDate: "2093-01-10", customerId },
        [0, 1, 2].map(() => ({ specId: spec.id, sourcePartnerId: supplierId, quantity: "1", unitPrice: "100" })),
      );
      const [{ documentId }] = await db
        .select({ documentId: salesLines.documentId })
        .from(salesLines)
        .where(eq(salesLines.id, lineIds[0]));
      const r = await saveSettlementUnit(
        USER,
        settlementForm({ side: "receivable", partnerId: customerId, documentIds: [documentId] }),
        db,
      );
      const m = (lineId: string) => ({ documentId, lineId, specId: spec.id, sourcePartnerId: supplierId });
      const layout: PrintLayout = {
        mergeGroups: [
          {
            id: crypto.randomUUID(),
            sortOrder: 0,
            displayDate: "2093-01-15",
            displayItemId: base.itemId,
            displayPartnerId: supplierId,
            memo: "まとめた",
            showSpec: true,
            members: [m(lineIds[0]), m(lineIds[1])],
          },
        ],
        lineSpecs: [{ documentId, lineId: lineIds[2], showSpec: false }],
      };
      await savePrintLayout(USER, { id: r.id, version: 1, layout }, db);
      const lines = settlementVersionSnapshot.parse((await versions(db, r.id)).at(-1)!.snapshot).lines!;
      const merge = lines.find((l) => l.kind === "merge")!;
      expect(merge).toMatchObject({ date: "2093-01-15", supplierName, memo: "まとめた" });
      expect(merge.name).toBe(`${item.name}：2L`);
      expect(lines.find((l) => l.kind === "line")!.name).toBe(item.name);
    });
  });
});
