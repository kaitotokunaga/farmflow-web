// 責務: 仕入明細の振り分け（元を減らし、確定した明細を後ろに足して伝票 1 の保存を通す）を実 Postgres で確かめる（ロールバックで後片付け）
import { asc, eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import type { Db } from "@/platform/db/client";
import {
  purchaseDocuments,
  purchaseDocumentVersions,
  purchaseLineAuxiliaries,
  purchaseLines,
  settlementUnits,
} from "@/platform/db/schema";
import { BusinessError, CONFLICT_MESSAGE } from "@/platform/errors";
import {
  lineForm,
  purchaseForm,
  seedAuxiliaryType,
  seedCategory,
  seedPartner,
  USER,
} from "@/testing/purchase-fixtures";
import { withRollback } from "@/testing/with-rollback";

import { SPLIT_GROSS_MESSAGE, SplitLineInput } from "../rules/line-split";
import { savePurchase } from "./save-purchase";
import { settlePurchaseLine } from "./settle-purchase-line";
import { SettleLineInput } from "../rules/supplier-flow";
import { splitPurchaseLine } from "./split-purchase-line";

const versionCount = async (db: Db, id: string) =>
  (await db.select().from(purchaseDocumentVersions).where(eq(purchaseDocumentVersions.documentId, id))).length;
const linesOf = (db: Db, id: string) =>
  db.select().from(purchaseLines).where(eq(purchaseLines.documentId, id)).orderBy(asc(purchaseLines.lineNo));

/** 厳密でない・付帯 ON の重量清算の区分に、総重量 1000 の未確定の明細 1 つ */
async function setup(db: Db) {
  const c = await seedCategory(db, {
    pricingMode: "weight_settlement",
    splitInventoryBySupplier: true,
    requiresStrictInboundQuantity: false,
    allowsAuxiliaryQuantity: true,
  });
  const aux = await seedAuxiliaryType(db, c.categoryId, "コンテナ", "個");
  const partnerId = await seedPartner(db);
  const line = lineForm({
    specId: c.specId,
    pricingMode: "weight_settlement",
    requiresStrictInboundQuantity: false,
    grossQuantity: "1000",
    inboundQuantity: "1000",
    quantity: "",
    unitPrice: "100",
    auxiliaries: [{ typeId: aux.id, quantity: "3" }],
  });
  const { id } = await savePurchase(USER, purchaseForm({ categoryId: c.categoryId, partnerId, lines: [line] }), db);
  const [l1] = await linesOf(db, id);
  return { id, l1, partnerId };
}

const input = (o: {
  documentId: string;
  lineId: string;
  version?: number;
  grossQuantity?: string;
  inboundQuantity?: string;
}) =>
  SplitLineInput.parse({
    version: 1,
    grossQuantity: "400",
    inboundQuantity: "",
    quantity: "390",
    unitPrice: "120",
    ...o,
  });

/** 厳密な区分に 3 明細（真ん中を振り分ける。最後は総重量が負） */
async function setupStrict(db: Db) {
  const c = await seedCategory(db, {
    pricingMode: "weight_settlement",
    splitInventoryBySupplier: true,
    requiresStrictInboundQuantity: true,
  });
  const partnerId = await seedPartner(db);
  const line = (gross: string, inbound: string) =>
    lineForm({
      specId: c.specId,
      pricingMode: "weight_settlement",
      requiresStrictInboundQuantity: true,
      grossQuantity: gross,
      inboundQuantity: inbound,
      quantity: "",
      unitPrice: "100",
    });
  const { id } = await savePurchase(
    USER,
    purchaseForm({
      categoryId: c.categoryId,
      partnerId,
      lines: [line("10", "9"), line("1000", "950"), line("-5", "-5")],
    }),
    db,
  );
  return { id, lines: await linesOf(db, id) };
}

describe("splitPurchaseLine", () => {
  it("厳密な区分: 入庫重量を入力から引き、新しい明細は元のすぐ後ろ（最後ではない）。入庫重量の合計は同じ", () =>
    withRollback(async (db) => {
      const s = await setupStrict(db);
      await splitPurchaseLine(
        USER,
        input({ documentId: s.id, lineId: s.lines[1].id, grossQuantity: "400", inboundQuantity: "380" }),
        db,
      );
      const after = await linesOf(db, s.id);
      expect(after.map((l) => [l.grossQuantity, l.inboundQuantity, l.quantity])).toEqual([
        ["10.0000", "9.0000", null],
        ["600.0000", "570.0000", null],
        ["400.0000", "380.0000", "390.0000"],
        ["-5.0000", "-5.0000", null],
      ]);
      expect(after[1].id).toBe(s.lines[1].id);
      const sum = (ls: typeof after) => ls.reduce((a, l) => a + Number(l.inboundQuantity), 0);
      expect(sum(after)).toBe(sum(s.lines));
    }));

  it("総重量が負の明細は入力の誤りで、保存しない", () =>
    withRollback(async (db) => {
      const s = await setupStrict(db);
      const e = await splitPurchaseLine(
        USER,
        input({ documentId: s.id, lineId: s.lines[2].id, grossQuantity: "1" }),
        db,
      ).catch((x) => x);
      expect(e).toBeInstanceOf(BusinessError);
      expect(e.code).toBe("invalid_input");
      expect(await versionCount(db, s.id)).toBe(1);
    }));

  it("1000 から 400 を振り分けると、元が 600 で未確定、すぐ後ろに 400 の確定した明細が増える", () =>
    withRollback(async (db) => {
      const s = await setup(db);
      expect(await splitPurchaseLine(USER, input({ documentId: s.id, lineId: s.l1.id }), db)).toEqual({
        id: s.id,
        version: 2,
      });
      const [a, b] = await linesOf(db, s.id);
      expect(a).toMatchObject({ id: s.l1.id, grossQuantity: "600.0000", inboundQuantity: "600.0000", quantity: null });
      expect(b).toMatchObject({
        specId: s.l1.specId,
        grossQuantity: "400.0000",
        inboundQuantity: "400.0000",
        quantity: "390.0000",
        unitPrice: "120.0000",
        unitPriceTaxMode: s.l1.unitPriceTaxMode,
        taxCategoryId: s.l1.taxCategoryId,
        memo: null,
      });
      expect(b.lineAmount).not.toBeNull();
      expect(await versionCount(db, s.id)).toBe(2);
    }));

  it("付帯数量は元の明細に残る", () =>
    withRollback(async (db) => {
      const s = await setup(db);
      await splitPurchaseLine(USER, input({ documentId: s.id, lineId: s.l1.id }), db);
      const [a, b] = await linesOf(db, s.id);
      const auxOf = (lineId: string) =>
        db.select().from(purchaseLineAuxiliaries).where(eq(purchaseLineAuxiliaries.lineId, lineId));
      expect((await auxOf(a.id)).map((x) => x.quantity)).toEqual(["3.0000"]);
      expect(await auxOf(b.id)).toEqual([]);
    }));

  it("古い版は conflict", () =>
    withRollback(async (db) => {
      const s = await setup(db);
      await expect(
        splitPurchaseLine(USER, input({ documentId: s.id, lineId: s.l1.id, version: 2 }), db),
      ).rejects.toThrow(CONFLICT_MESSAGE);
    }));

  it("確定済みの明細は入力の誤りで、保存しない", () =>
    withRollback(async (db) => {
      const s = await setup(db);
      await settlePurchaseLine(
        USER,
        SettleLineInput.parse({ documentId: s.id, version: 1, lineId: s.l1.id, quantity: "990", unitPrice: "100" }),
        db,
      );
      const e = await splitPurchaseLine(USER, input({ documentId: s.id, lineId: s.l1.id, version: 2 }), db).catch(
        (x) => x,
      );
      expect(e).toBeInstanceOf(BusinessError);
      expect(e.code).toBe("invalid_input");
      expect(await versionCount(db, s.id)).toBe(2);
    }));

  it("総重量が元と等しいと grossQuantity の欄に誤り", () =>
    withRollback(async (db) => {
      const s = await setup(db);
      const e = await splitPurchaseLine(
        USER,
        input({ documentId: s.id, lineId: s.l1.id, grossQuantity: "1000" }),
        db,
      ).catch((x) => x);
      expect(e.fieldErrors).toEqual({ grossQuantity: [SPLIT_GROSS_MESSAGE] });
    }));

  it("支払に入った仕入は伝票 1 と同じ誤りで拒む", () =>
    withRollback(async (db) => {
      const s = await setup(db);
      const [u] = await db
        .insert(settlementUnits)
        .values({
          side: "payable",
          unitNumber: "S-T-0921",
          partnerId: s.partnerId,
          name: "支払T",
          issueDate: "2090-01-31",
        })
        .returning({ id: settlementUnits.id });
      await db.update(purchaseDocuments).set({ settlementUnitId: u.id }).where(eq(purchaseDocuments.id, s.id));
      await expect(splitPurchaseLine(USER, input({ documentId: s.id, lineId: s.l1.id }), db)).rejects.toThrow(
        "支払 S-T-0921 に入っているため、支払の画面ができるまで直せません。",
      );
      expect(await linesOf(db, s.id)).toHaveLength(1);
    }));
});
