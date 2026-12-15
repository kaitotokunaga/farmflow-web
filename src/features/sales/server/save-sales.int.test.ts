// 責務: 販売の保存（採番・版・紐づけ・拒む場合・在庫不足）を実 Postgres で確かめる（ロールバックで後片付け）
import { asc, eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import type { Db } from "@/platform/db/client";
import {
  inventoryBalances,
  purchaseDocuments,
  salesDocuments,
  salesDocumentVersions,
  salesLineAllocations,
  salesLines,
  surchargeTypes,
} from "@/platform/db/schema";
import { BusinessError, CONFLICT_MESSAGE, NOT_FOUND_MESSAGE } from "@/platform/errors";
import { FixLineInput, fixPurchaseLine, SettleLineInput, settlePurchaseLine } from "@/features/purchases";
import { seedCategory, seedSpec, USER } from "@/testing/purchase-fixtures";
import { salesForm, salesLine, seedPurchaseLine, setupSales } from "@/testing/sales-fixtures";
import { seedCash, seedInvoices } from "@/testing/settlement-fixtures";
import { withRollback } from "@/testing/with-rollback";

import {
  ALLOCATION_FIXED_MESSAGE,
  ALLOCATION_SPEC_MISMATCH_MESSAGE,
  ALLOCATION_VOIDED_MESSAGE,
  fixedAllocationMessage,
} from "../rules/sales-input";
import { SalesSnapshot } from "../rules/version-snapshot";
import { listAllocationCandidates } from "./allocation-candidates";
import { deleteSales } from "./delete-sales";
import { getSalesForm } from "./sales-forms";
import { RENUMBER_REQUIRED_MESSAGE, SHORTAGE_CONFIRM_REQUIRED_MESSAGE, saveSales } from "./save-sales";

const doc = async (db: Db, id: string) => (await db.select().from(salesDocuments).where(eq(salesDocuments.id, id)))[0];
const linesOf = (db: Db, id: string) =>
  db.select().from(salesLines).where(eq(salesLines.documentId, id)).orderBy(asc(salesLines.lineNo));
const allocsOf = (db: Db, lineId: string) =>
  db
    .select()
    .from(salesLineAllocations)
    .where(eq(salesLineAllocations.salesLineId, lineId))
    .orderBy(asc(salesLineAllocations.sortOrder));
const versionsOf = (db: Db, id: string) =>
  db
    .select()
    .from(salesDocumentVersions)
    .where(eq(salesDocumentVersions.documentId, id))
    .orderBy(asc(salesDocumentVersions.version));
const elsewhere = async (db: Db, specId: string, purchaseLineId: string, exclude: string | null = null) =>
  (await listAllocationCandidates({ specId, excludeSalesDocumentId: exclude }, db)).find(
    (c) => c.purchaseLineId === purchaseLineId,
  )?.allocatedElsewhere;
const stock = async (db: Db, specId: string, partnerId: string) =>
  Number(
    (await db.select().from(inventoryBalances).where(eq(inventoryBalances.specId, specId))).find(
      (r) => r.partnerId === partnerId,
    )?.quantity,
  );

/** 重量清算の区分に、仕入 2 つ（田中 1000kg・佐藤 400kg）と 500kg の販売を用意する */
async function setup(db: Db) {
  const s = await setupSales(db);
  const tanaka = await seedPurchaseLine(db, s, { gross: "1000", date: "2090-01-05" });
  const sato = await seedPurchaseLine(db, s, { gross: "400", date: "2090-01-06" });
  const line = (allocations: { purchaseLineId: string; quantity: string }[], quantity = "500") =>
    salesLine({ categoryId: s.categoryId, specId: s.specId, quantity, allocations });
  return { ...s, tanaka, sato, line };
}

const rejects = async (p: Promise<unknown>) => {
  const e = await p.then(
    () => null,
    (err: unknown) => err,
  );
  expect(e).toBeInstanceOf(BusinessError);
  return e as BusinessError;
};

describe("saveSales", () => {
  it("新規: 番号 S-yyyyMM-001・版 1・2 つの仕入へ 300/200 で紐づけ（仕入先は null）・金額・版のスナップショット", () =>
    withRollback(async (db) => {
      const s = await setup(db);
      const r = await saveSales(
        USER,
        salesForm({
          customerId: s.customerId,
          lines: [
            s.line([
              { purchaseLineId: s.tanaka.purchaseLineId, quantity: "300" },
              { purchaseLineId: s.sato.purchaseLineId, quantity: "200" },
            ]),
          ],
        }),
        db,
      );
      expect(r).toMatchObject({ documentNumber: "S-209001-001", version: 1 });
      expect(await doc(db, r.id)).toMatchObject({
        roundingMethod: "ceiling",
        shippingStatus: "pending",
        version: 1,
      });
      const [l] = await linesOf(db, r.id);
      expect(l).toMatchObject({ lineNo: 1, sourcePartnerId: null, lineAmount: 50000 });
      expect((await allocsOf(db, l.id)).map((a) => [a.purchaseLineId, Number(a.quantity), a.sortOrder])).toEqual([
        [s.tanaka.purchaseLineId, 300, 0],
        [s.sato.purchaseLineId, 200, 1],
      ]);
      expect(await elsewhere(db, s.specId, s.tanaka.purchaseLineId)).toBe("300");
      expect(await elsewhere(db, s.specId, s.tanaka.purchaseLineId, r.id)).toBe("0");
      // 在庫は紐づけた仕入先から引く
      expect(await stock(db, s.specId, s.tanaka.partnerId)).toBe(700);
      expect(await stock(db, s.specId, s.sato.partnerId)).toBe(200);

      const vs = await versionsOf(db, r.id);
      expect(vs.map((v) => [v.version, v.change])).toEqual([[1, "created"]]);
      const snap = SalesSnapshot.parse(vs[0].snapshot);
      expect(snap.lines[0].allocations.map((a) => [a.purchaseDocumentNumber, a.partnerId, Number(a.quantity)])).toEqual(
        [
          [s.tanaka.documentNumber, s.tanaka.partnerId, 300],
          [s.sato.documentNumber, s.sato.partnerId, 200],
        ],
      );
    }));

  it("加算は区分が許す種類だけ。単価が空ならマスタの値、名前は写し、金額は (単価+加算)×数量を一度だけ丸める", () =>
    withRollback(async (db) => {
      const s = await setupSales(db, {
        pricingMode: "standard",
        splitInventoryBySupplier: false,
        allowsSurcharge: true,
      });
      const [t] = await db
        .insert(surchargeTypes)
        .values({ itemCategoryId: s.categoryId, name: "加算T", surchargeUnitPrice: 20 })
        .returning({ id: surchargeTypes.id });
      const other = await seedCategory(db, { allowsSurcharge: false });
      const line = salesLine({
        categoryId: s.categoryId,
        specId: s.specId,
        quantity: "3",
        unitPrice: "100.5",
        surchargeTypeId: t.id,
        allocate: false,
      });
      const r = await saveSales(USER, salesForm({ customerId: s.customerId, lines: [line] }), db);
      const [l] = await linesOf(db, r.id);
      // (100.5 + 20) × 3 = 361.5 → 切り上げ 362
      expect(l).toMatchObject({ surchargeName: "加算T", surchargeUnitPrice: 20, lineAmount: 362 });
      const snap = SalesSnapshot.parse((await versionsOf(db, r.id))[0].snapshot);
      expect(snap.lines[0]).toMatchObject({ surchargeName: "加算T", surchargeUnitPrice: 20, surchargeAmount: 60 });
      // 別の区分の加算は見つからない
      await expect(
        saveSales(
          USER,
          salesForm({
            customerId: s.customerId,
            lines: [{ ...line, categoryId: other.categoryId, specId: other.specId }],
          }),
          db,
        ),
      ).rejects.toThrow(NOT_FOUND_MESSAGE);
    }));

  it("編集: 版が上がり、古い版は競合、同じ月は番号そのまま、別の月は確認のうえ振り直し、端数は変わらない", () =>
    withRollback(async (db) => {
      const s = await setup(db);
      const alloc = [{ purchaseLineId: s.tanaka.purchaseLineId, quantity: "500" }];
      const { id } = await saveSales(USER, salesForm({ customerId: s.customerId, lines: [s.line(alloc)] }), db);
      const lineId = (await linesOf(db, id))[0].id;
      const edit = (version: number, salesDate: string, renumberConfirmed = false) =>
        saveSales(
          USER,
          salesForm({
            customerId: s.customerId,
            id,
            version,
            salesDate,
            renumberConfirmed,
            lines: [{ ...s.line(alloc), id: lineId }],
          }),
          db,
        );

      expect(await edit(1, "2090-01-25")).toMatchObject({ documentNumber: "S-209001-001", version: 2 });
      await expect(edit(1, "2090-01-26")).rejects.toThrow(CONFLICT_MESSAGE);
      await expect(edit(2, "2090-03-05")).rejects.toThrow(RENUMBER_REQUIRED_MESSAGE);
      expect((await doc(db, id)).version).toBe(2);

      expect(await edit(2, "2090-03-05", true)).toMatchObject({ documentNumber: "S-209003-001", version: 3 });
      expect(await doc(db, id)).toMatchObject({ version: 3, salesDate: "2090-03-05", roundingMethod: "ceiling" });
      expect((await versionsOf(db, id)).map((v) => v.change)).toEqual(["created", "updated", "updated"]);
    }));

  it("編集で A を外して B を足すと、A の紐づけ行は残らず A の残りが戻る（Review Focus 2）", () =>
    withRollback(async (db) => {
      const s = await setup(db);
      const { id } = await saveSales(
        USER,
        salesForm({
          customerId: s.customerId,
          lines: [s.line([{ purchaseLineId: s.tanaka.purchaseLineId, quantity: "500" }])],
        }),
        db,
      );
      const lineId = (await linesOf(db, id))[0].id;
      expect(await elsewhere(db, s.specId, s.tanaka.purchaseLineId)).toBe("500");

      await saveSales(
        USER,
        salesForm({
          customerId: s.customerId,
          id,
          version: 1,
          lines: [{ ...s.line([{ purchaseLineId: s.sato.purchaseLineId, quantity: "500" }]), id: lineId }],
        }),
        db,
      );
      expect((await allocsOf(db, lineId)).map((a) => a.purchaseLineId)).toEqual([s.sato.purchaseLineId]);
      expect(await elsewhere(db, s.specId, s.tanaka.purchaseLineId)).toBe("0");
      expect(await elsewhere(db, s.specId, s.sato.purchaseLineId)).toBe("500");
      expect(await stock(db, s.specId, s.tanaka.partnerId)).toBe(1000);
    }));

  it("紐づける ⇄ 紐づけない: 紐づけないにすると行が消え仕入先が入り、戻すと仕入先が null になる（Review Focus 4）", () =>
    withRollback(async (db) => {
      const s = await setup(db);
      const { id } = await saveSales(
        USER,
        salesForm({
          customerId: s.customerId,
          lines: [s.line([{ purchaseLineId: s.tanaka.purchaseLineId, quantity: "500" }])],
        }),
        db,
      );
      const lineId = (await linesOf(db, id))[0].id;
      const save = (version: number, line: ReturnType<typeof salesLine>) =>
        saveSales(USER, salesForm({ customerId: s.customerId, id, version, lines: [{ ...line, id: lineId }] }), db);

      // 紐づけない: 仕入先は必須（この区分は仕入先で在庫を分ける）
      const noSource = await rejects(save(1, { ...s.line([]), allocate: false }));
      expect(noSource.fieldErrors).toHaveProperty(["lines.0.sourcePartnerId"]);
      await save(1, { ...s.line([]), allocate: false, sourcePartnerId: s.sato.partnerId });
      expect(await allocsOf(db, lineId)).toEqual([]);
      expect((await linesOf(db, id))[0].sourcePartnerId).toBe(s.sato.partnerId);
      expect(await elsewhere(db, s.specId, s.tanaka.purchaseLineId)).toBe("0");
      expect(await stock(db, s.specId, s.sato.partnerId)).toBe(400); // 紐づけない重量清算の販売は在庫を減らさない

      await save(2, s.line([{ purchaseLineId: s.tanaka.purchaseLineId, quantity: "500" }]));
      expect((await linesOf(db, id))[0].sourcePartnerId).toBeNull();
      expect(await allocsOf(db, lineId)).toHaveLength(1);
      // 紐づける明細に仕入先を付けて送っても入らない
      await save(3, {
        ...s.line([{ purchaseLineId: s.tanaka.purchaseLineId, quantity: "500" }]),
        sourcePartnerId: s.sato.partnerId,
      });
      expect((await linesOf(db, id))[0].sourcePartnerId).toBeNull();
    }));

  it("別の規格・取り消した仕入は明細のフィールドの誤りで拒み、合計がずれても拒む。残りを超える kg は保存できる", () =>
    withRollback(async (db) => {
      const s = await setup(db);
      const otherSpec = await seedCategory(db, { pricingMode: "weight_settlement", splitInventoryBySupplier: true });
      const wrongSpec = await seedPurchaseLine(db, otherSpec, { gross: "900" });
      const voided = await seedPurchaseLine(db, s, { gross: "900" });
      await db
        .update(purchaseDocuments)
        .set({ voidedAt: new Date() })
        .where(eq(purchaseDocuments.id, voided.purchaseDocumentId));
      const save = (a: { purchaseLineId: string; quantity: string }[], quantity = "500") =>
        saveSales(USER, salesForm({ customerId: s.customerId, lines: [s.line(a, quantity)] }), db);

      const e1 = await rejects(save([{ purchaseLineId: wrongSpec.purchaseLineId, quantity: "500" }]));
      expect(e1.fieldErrors).toEqual({ "lines.0.allocations.0.purchaseLineId": [ALLOCATION_SPEC_MISMATCH_MESSAGE] });
      const e2 = await rejects(save([{ purchaseLineId: voided.purchaseLineId, quantity: "500" }]));
      expect(e2.fieldErrors).toEqual({ "lines.0.allocations.0.purchaseLineId": [ALLOCATION_VOIDED_MESSAGE] });
      const e3 = await rejects(save([{ purchaseLineId: s.tanaka.purchaseLineId, quantity: "450" }]));
      expect(e3.fieldErrors?.["lines.0.allocations"]).toEqual([
        expect.stringMatching(/^紐づけた重量の合計（450.+）を明細の重量（500.+）と同じにしてください。$/),
      ]);
      await expect(save([{ purchaseLineId: crypto.randomUUID(), quantity: "500" }])).rejects.toThrow(NOT_FOUND_MESSAGE);

      // 佐藤は 400kg しか無いが 500kg 紐づけられる
      const r = await save([{ purchaseLineId: s.sato.purchaseLineId, quantity: "500" }]);
      expect(await elsewhere(db, s.specId, s.sato.purchaseLineId)).toBe("500");
      expect(r.version).toBe(1);
    }));

  it("同じ販売の 2 つの明細が同じ仕入の明細を選べる。別の販売から見た allocatedElsewhere は両方の和（Review Focus 5）", () =>
    withRollback(async (db) => {
      const s = await setup(db);
      const a = [{ purchaseLineId: s.tanaka.purchaseLineId, quantity: "100" }];
      const b = [{ purchaseLineId: s.tanaka.purchaseLineId, quantity: "50" }];
      const { id } = await saveSales(
        USER,
        salesForm({ customerId: s.customerId, lines: [s.line(a, "100"), s.line(b, "50")] }),
        db,
      );
      expect(await elsewhere(db, s.specId, s.tanaka.purchaseLineId)).toBe("150");
      expect(await elsewhere(db, s.specId, s.tanaka.purchaseLineId, id)).toBe("0");
      expect(await stock(db, s.specId, s.tanaka.partnerId)).toBe(850);
    }));

  it("明細を消す・並べ替えると line_no は 1 から振り直され、他の販売の明細 id は見つからない", () =>
    withRollback(async (db) => {
      const s = await setup(db);
      const one = (q: string) => s.line([{ purchaseLineId: s.tanaka.purchaseLineId, quantity: q }], q);
      const { id } = await saveSales(
        USER,
        salesForm({ customerId: s.customerId, lines: [one("1"), one("2"), one("3")] }),
        db,
      );
      const [a, , c] = await linesOf(db, id);
      await saveSales(
        USER,
        salesForm({
          customerId: s.customerId,
          id,
          version: 1,
          lines: [{ ...one("3"), id: c.id }, one("4"), { ...one("1"), id: a.id }],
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

      const other = await saveSales(USER, salesForm({ customerId: s.customerId, lines: [one("5")] }), db);
      const foreign = (await linesOf(db, other.id))[0].id;
      await expect(
        saveSales(
          USER,
          salesForm({ customerId: s.customerId, id, version: 2, lines: [{ ...one("5"), id: foreign }] }),
          db,
        ),
      ).rejects.toThrow(NOT_FOUND_MESSAGE);
    }));

  it("在庫不足は確認が無ければ拒み（何も残らない）、確認があれば保存できる。足りていれば確認は要らない", () =>
    withRollback(async (db) => {
      const s = await setup(db);
      const form = (quantity: string, shortageConfirmed: boolean) =>
        salesForm({
          customerId: s.customerId,
          shortageConfirmed,
          lines: [s.line([{ purchaseLineId: s.sato.purchaseLineId, quantity }], quantity)],
        });
      await expect(saveSales(USER, form("500", false), db)).rejects.toThrow(SHORTAGE_CONFIRM_REQUIRED_MESSAGE);
      expect(await db.select().from(salesDocuments)).toEqual([]);
      expect((await saveSales(USER, form("500", true), db)).documentNumber).toBe("S-209001-001");
      expect(await stock(db, s.specId, s.sato.partnerId)).toBe(-100);
      // 田中は足りている
      const ok = salesForm({
        customerId: s.customerId,
        shortageConfirmed: false,
        lines: [s.line([{ purchaseLineId: s.tanaka.purchaseLineId, quantity: "500" }])],
      });
      expect((await saveSales(USER, ok, db)).documentNumber).toBe("S-209001-002");
    }));

  it("在庫不足は明細ごとに見る（WinUI 版と同じ）: 300 を 2 行は足りる、600 の 1 行は不足、編集は保存済みの量を戻す", () =>
    withRollback(async (db) => {
      const s = await setup(db);
      const p = await seedPurchaseLine(db, s, { gross: "500" });
      const plain = (q: string, id: string | null = null, from: { purchaseLineId: string } = p) => ({
        ...s.line([{ purchaseLineId: from.purchaseLineId, quantity: q }], q),
        id,
      });
      const form = (lines: ReturnType<typeof plain>[], o: { id?: string; version?: number } = {}) =>
        salesForm({ customerId: s.customerId, shortageConfirmed: false, lines, ...o });

      await expect(saveSales(USER, form([plain("600")]), db)).rejects.toThrow(SHORTAGE_CONFIRM_REQUIRED_MESSAGE);
      expect(await db.select().from(salesDocuments)).toEqual([]);
      // 2 行の合計は 600 だが、明細ごとには 500 に対して 300 なので不足にしない
      expect((await saveSales(USER, form([plain("300"), plain("300")]), db)).version).toBe(1);

      // 編集: 400 の販売（残り 100）をそのまま保存し直しても不足にならない。600 に増やすと不足
      const q = await seedPurchaseLine(db, s, { gross: "500" });
      const sale = await saveSales(
        USER,
        salesForm({
          customerId: s.customerId,
          shortageConfirmed: false,
          lines: [plain("400", null, q)],
        }),
        db,
      );
      expect(await stock(db, s.specId, q.partnerId)).toBe(100);
      const lineId = (await linesOf(db, sale.id))[0].id;
      const edit = (quantity: string, version: number) =>
        saveSales(USER, form([plain(quantity, lineId, q)], { id: sale.id, version }), db);
      expect((await edit("400", 1)).version).toBe(2);
      await expect(edit("600", 2)).rejects.toThrow(SHORTAGE_CONFIRM_REQUIRED_MESSAGE);
    }));

  it("在庫不足は明細の中では在庫のキーごとに足して見る: 同じ仕入先の 2 つの仕入へ 300 + 200（在庫 400）は確認が要る。仕入先が別なら別々に見る", () =>
    withRollback(async (db) => {
      const s = await setup(db);
      const p1 = await seedPurchaseLine(db, s, { gross: "200" });
      const p2 = await seedPurchaseLine(db, s, { partnerId: p1.partnerId, gross: "200" });
      expect(await stock(db, s.specId, p1.partnerId)).toBe(400);
      const form = (allocations: { purchaseLineId: string; quantity: string }[], shortageConfirmed: boolean) =>
        salesForm({ customerId: s.customerId, shortageConfirmed, lines: [s.line(allocations)] });
      const same = [
        { purchaseLineId: p1.purchaseLineId, quantity: "300" },
        { purchaseLineId: p2.purchaseLineId, quantity: "200" },
      ];
      // 紐づけ 1 つずつなら 300・200 とも 400 に足りるが、同じキーなので 500 で見て 100 不足
      await expect(saveSales(USER, form(same, false), db)).rejects.toThrow(SHORTAGE_CONFIRM_REQUIRED_MESSAGE);
      expect(await db.select().from(salesDocuments)).toEqual([]);
      expect((await saveSales(USER, form(same, true), db)).version).toBe(1);
      expect(await stock(db, s.specId, p1.partnerId)).toBe(-100);
      // 田中（1000）と佐藤（400）へ 300 + 200 は、仕入先ごとに足りるので確認は要らない
      const apart = [
        { purchaseLineId: s.tanaka.purchaseLineId, quantity: "300" },
        { purchaseLineId: s.sato.purchaseLineId, quantity: "200" },
      ];
      expect((await saveSales(USER, form(apart, false), db)).version).toBe(1);
    }));

  it("仕入の残りを超えて紐づけても保存できる（残りは負になるだけ。在庫が足りていれば確認も要らない）", () =>
    withRollback(async (db) => {
      const s = await setup(db);
      // 佐藤の仕入の明細は総重量 400。別の仕入（同じ仕入先）で在庫は足りるようにしておく
      await seedPurchaseLine(db, s, { partnerId: s.sato.partnerId, gross: "1000" });
      const r = await saveSales(
        USER,
        salesForm({
          customerId: s.customerId,
          shortageConfirmed: false,
          lines: [s.line([{ purchaseLineId: s.sato.purchaseLineId, quantity: "500" }])],
        }),
        db,
      );
      expect(r.version).toBe(1);
      expect(await elsewhere(db, s.specId, s.sato.purchaseLineId)).toBe("500");
      const [line] = await linesOf(db, r.id);
      expect((await allocsOf(db, line.id)).map((a) => Number(a.quantity))).toEqual([500]);
    }));

  it("入金のある請求に入った販売を減額すると、外した超過を返す", () =>
    withRollback(async (db) => {
      const s = await seedInvoices(db, "2097");
      const { unitId, edit } = await s.invoice("50");
      await seedCash(db, {
        side: "receivable",
        partnerId: s.customerId,
        amount: 5000,
        entryDate: "2097-02-01",
        unitId,
      });
      expect((await edit("30")).overpay).toEqual({
        side: "receivable",
        partnerId: s.customerId,
        amount: 2000,
        balance: 2000,
      });
    }));

  it("取り消すと版が上がり voided_at が入り、残りと在庫から外れる（Review Focus 3）。二度目と編集は拒む", () =>
    withRollback(async (db) => {
      const s = await setup(db);
      const { id } = await saveSales(
        USER,
        salesForm({
          customerId: s.customerId,
          lines: [s.line([{ purchaseLineId: s.tanaka.purchaseLineId, quantity: "500" }])],
        }),
        db,
      );
      await expect(deleteSales(USER, { id, version: 2 }, db)).rejects.toThrow(CONFLICT_MESSAGE);
      await deleteSales(USER, { id, version: 1 }, db);
      expect(await doc(db, id)).toMatchObject({ version: 2 });
      expect((await doc(db, id)).voidedAt).not.toBeNull();
      expect((await versionsOf(db, id)).map((v) => v.change)).toEqual(["created", "voided"]);
      expect(SalesSnapshot.parse((await versionsOf(db, id))[1].snapshot).voidedAt).not.toBeNull();
      expect(await elsewhere(db, s.specId, s.tanaka.purchaseLineId)).toBe("0");
      expect(await stock(db, s.specId, s.tanaka.partnerId)).toBe(1000);

      await expect(deleteSales(USER, { id, version: 2 }, db)).rejects.toThrow("この販売は削除されています。");
      await expect(
        saveSales(
          USER,
          salesForm({
            customerId: s.customerId,
            id,
            version: 2,
            lines: [s.line([{ purchaseLineId: s.tanaka.purchaseLineId, quantity: "500" }])],
          }),
          db,
        ),
      ).rejects.toThrow("この販売は削除されています。");
    }));
});

describe("確定した仕入の明細への紐づけ（設計 2026-12-11 §4.3）", () => {
  /** 田中の仕入の明細に清算重量を入れて確定する */
  const fix = async (db: Db, p: { purchaseDocumentId: string; purchaseLineId: string }) => {
    await settlePurchaseLine(
      USER,
      SettleLineInput.parse({
        documentId: p.purchaseDocumentId,
        version: 1,
        lineId: p.purchaseLineId,
        quantity: "990",
        unitPrice: "100",
      }),
      db,
    );
    await fixPurchaseLine(
      USER,
      FixLineInput.parse({ documentId: p.purchaseDocumentId, version: 2, lineId: p.purchaseLineId }),
      db,
    );
  };

  it("確定した明細を新しく選ぶと明細の誤りで拒む", () =>
    withRollback(async (db) => {
      const s = await setup(db);
      await fix(db, s.tanaka);
      const e = await rejects(
        saveSales(
          USER,
          salesForm({
            customerId: s.customerId,
            lines: [s.line([{ purchaseLineId: s.tanaka.purchaseLineId, quantity: "500" }])],
          }),
          db,
        ),
      );
      expect(e.fieldErrors).toEqual({ "lines.0.allocations.0.purchaseLineId": [ALLOCATION_FIXED_MESSAGE] });
    }));

  it("確定した明細への既存の紐づけは kg を変える・外す・販売の取消を拒み、単価だけの保存は通る（在庫不足の確認も要らない。Review Focus 3）", () =>
    withRollback(async (db) => {
      const s = await setup(db);
      const { id } = await saveSales(
        USER,
        salesForm({
          customerId: s.customerId,
          lines: [
            s.line([
              { purchaseLineId: s.tanaka.purchaseLineId, quantity: "300" },
              { purchaseLineId: s.sato.purchaseLineId, quantity: "200" },
            ]),
          ],
        }),
        db,
      );
      const [l] = await linesOf(db, id);
      await fix(db, s.tanaka);
      expect((await getSalesForm(id, db))?.document?.lines[0].allocations.map((a) => a.fixed)).toEqual([true, false]);
      const message = fixedAllocationMessage(s.tanaka.documentNumber);
      const edit = (allocations: { purchaseLineId: string; quantity: string }[], quantity: string, unitPrice = "100") =>
        saveSales(
          USER,
          salesForm({
            customerId: s.customerId,
            id,
            version: 1,
            shortageConfirmed: false,
            lines: [{ ...s.line(allocations, quantity), id: l.id, unitPrice }],
          }),
          db,
        );
      expect(
        (
          await rejects(
            edit(
              [
                { purchaseLineId: s.tanaka.purchaseLineId, quantity: "250" },
                { purchaseLineId: s.sato.purchaseLineId, quantity: "250" },
              ],
              "500",
            ),
          )
        ).message,
      ).toBe(message);
      expect((await rejects(edit([{ purchaseLineId: s.sato.purchaseLineId, quantity: "200" }], "200"))).message).toBe(
        message,
      );
      expect((await rejects(deleteSales(USER, { id, version: 1 }, db))).message).toBe(message);

      const r = await edit(
        [
          { purchaseLineId: s.tanaka.purchaseLineId, quantity: "300" },
          { purchaseLineId: s.sato.purchaseLineId, quantity: "200" },
        ],
        "500",
        "120",
      );
      expect(r.version).toBe(2);
      expect((await allocsOf(db, l.id)).map((a) => [a.purchaseLineId, Number(a.quantity)])).toEqual([
        [s.tanaka.purchaseLineId, 300],
        [s.sato.purchaseLineId, 200],
      ]);
    }));

  it("確定した明細へ紐づく販売明細の品目を変える・紐づけを別の明細へ移す・明細を消すと、明細の誤りより先に確定の文言で拒む", () =>
    withRollback(async (db) => {
      const s = await setup(db);
      const { id } = await saveSales(
        USER,
        salesForm({
          customerId: s.customerId,
          lines: [
            s.line([{ purchaseLineId: s.tanaka.purchaseLineId, quantity: "300" }], "300"),
            s.line([{ purchaseLineId: s.sato.purchaseLineId, quantity: "200" }], "200"),
          ],
        }),
        db,
      );
      const [a, b] = await linesOf(db, id);
      await fix(db, s.tanaka);
      const message = fixedAllocationMessage(s.tanaka.documentNumber);
      const edit = (lines: ReturnType<typeof salesLine>[]) =>
        saveSales(USER, salesForm({ customerId: s.customerId, id, version: 1, lines }), db);
      const lineB = { ...s.line([{ purchaseLineId: s.sato.purchaseLineId, quantity: "200" }], "200"), id: b.id };

      const otherSpec = await seedSpec(db, s.categoryId, s.unitId);
      const changedSpec = {
        ...s.line([{ purchaseLineId: s.tanaka.purchaseLineId, quantity: "300" }], "300"),
        id: a.id,
        specId: otherSpec,
      };
      expect((await rejects(edit([changedSpec, lineB]))).message).toBe(message);

      const moved = [
        { ...s.line([], "300"), id: a.id },
        {
          ...s.line(
            [
              { purchaseLineId: s.sato.purchaseLineId, quantity: "200" },
              { purchaseLineId: s.tanaka.purchaseLineId, quantity: "300" },
            ],
            "500",
          ),
          id: b.id,
        },
      ];
      expect((await rejects(edit(moved))).message).toBe(message);

      expect((await rejects(edit([lineB]))).message).toBe(message);
    }));

  it("紐づけない重量清算の明細だけの販売は、在庫が足りなくても不足の確認を求めない（在庫も減らさない）", () =>
    withRollback(async (db) => {
      const s = await setup(db);
      const r = await saveSales(
        USER,
        salesForm({
          customerId: s.customerId,
          shortageConfirmed: false,
          lines: [
            salesLine({
              categoryId: s.categoryId,
              specId: s.specId,
              quantity: "5000",
              allocate: false,
              sourcePartnerId: s.sato.partnerId,
            }),
          ],
        }),
        db,
      );
      expect(r.version).toBe(1);
      expect(await stock(db, s.specId, s.sato.partnerId)).toBe(400);
    }));

  it("編集: 紐づけない重量清算の明細（在庫を引いていない）を紐づけに替えると、保存済みの量を足し戻さずに不足を見る", () =>
    withRollback(async (db) => {
      const s = await setup(db);
      const unallocated = salesLine({
        categoryId: s.categoryId,
        specId: s.specId,
        quantity: "300",
        allocate: false,
        sourcePartnerId: s.sato.partnerId,
      });
      const { id } = await saveSales(USER, salesForm({ customerId: s.customerId, lines: [unallocated] }), db);
      const [l] = await linesOf(db, id);
      expect(await stock(db, s.specId, s.sato.partnerId)).toBe(400);
      // 佐藤の在庫 400 に 500 を紐づける → 100 不足（保存済みの 300 を足し戻すと 700 で足りてしまう）
      const form = (shortageConfirmed: boolean) =>
        salesForm({
          customerId: s.customerId,
          id,
          version: 1,
          shortageConfirmed,
          lines: [{ ...s.line([{ purchaseLineId: s.sato.purchaseLineId, quantity: "500" }]), id: l.id }],
        });
      await expect(saveSales(USER, form(false), db)).rejects.toThrow(SHORTAGE_CONFIRM_REQUIRED_MESSAGE);
      expect((await saveSales(USER, form(true), db)).version).toBe(2);
      expect(await stock(db, s.specId, s.sato.partnerId)).toBe(-100);
    }));
});
