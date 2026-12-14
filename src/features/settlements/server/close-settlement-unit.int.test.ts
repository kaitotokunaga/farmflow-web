// 責務: 締め直し（closeSettlementUnit）の結合テスト（設計 §6.7）。期待の版なしの締め直し・状態の列・端数処理の世代の凍結。日付は 2093 年
import { asc, eq } from "drizzle-orm";
import { describe, expect, test } from "vitest";

import { deletePurchase } from "@/features/purchases";
import type { Db } from "@/platform/db/client";
import { purchaseLines, roundingRules, settlementUnitVersions, settlementUnits } from "@/platform/db/schema";
import { seedCategory, seedPartner, USER } from "@/testing/purchase-fixtures";
import { seedPurchase, settlementForm } from "@/testing/settlement-fixtures";
import { withRollback } from "@/testing/with-rollback";

import { settlementVersionSnapshot } from "../rules/version-snapshot";
import { closeSettlementUnit } from "./close-settlement-unit";
import { saveSettlementUnit } from "./save-settlement-unit";
import { setDeliveryStatus } from "./set-delivery-status";

const unitRow = async (db: Db, id: string) =>
  (await db.select().from(settlementUnits).where(eq(settlementUnits.id, id)))[0];
const versions = (db: Db, id: string) =>
  db
    .select()
    .from(settlementUnitVersions)
    .where(eq(settlementUnitVersions.unitId, id))
    .orderBy(asc(settlementUnitVersions.version));

async function setup(db: Db) {
  await db.insert(roundingRules).values({ target: "payable", method: "floor", effectiveFrom: "2093-01-01" });
  const c = await seedCategory(db);
  const partnerId = await seedPartner(db);
  return { c, partnerId };
}

describe("closeSettlementUnit", () => {
  test("期待の版なしで呼ぶと version が 1 上がり版（reclosed）。交付済なら金額が変わらなくても再交付必要", async () => {
    await withRollback(async (db) => {
      const s = await setup(db);
      const p = await seedPurchase(db, s.c, { partnerId: s.partnerId });
      const r = await saveSettlementUnit(
        USER,
        settlementForm({ side: "payable", partnerId: s.partnerId, documentIds: [p.id] }),
        db,
      );
      await setDeliveryStatus(USER, { id: r.id, version: 1, to: "delivered" }, db);
      const before = await unitRow(db, r.id);
      expect(await closeSettlementUnit(db, r.id, "reclosed")).toEqual({ version: 3 });
      const after = await unitRow(db, r.id);
      expect(after).toMatchObject({ version: 3, deliveryStatus: "needs_redelivery", clearingAmount: 1100 });
      expect(after.clearingAmount).toBe(before.clearingAmount);
      const v = await versions(db, r.id);
      expect(v.map((x) => x.change)).toEqual(["created", "updated", "reclosed"]);
      expect(settlementVersionSnapshot.parse(v[2].snapshot).header.deliveryStatus).toBe("needs_redelivery");
    });
  });

  test("状態の列: 取引の無い支払は決済済み・一度は決済済み。仕入を足して保存すると要精算", async () => {
    await withRollback(async (db) => {
      const s = await setup(db);
      const r = await saveSettlementUnit(USER, settlementForm({ side: "payable", partnerId: s.partnerId }), db);
      expect(await unitRow(db, r.id)).toMatchObject({
        cashProgress: "paid",
        hasBeenFullySettled: true,
        needsSettlement: false,
      });
      const p = await seedPurchase(db, s.c, { partnerId: s.partnerId });
      await saveSettlementUnit(
        USER,
        settlementForm({ side: "payable", partnerId: s.partnerId, documentIds: [p.id], id: r.id, version: 1 }),
        db,
      );
      expect(await unitRow(db, r.id)).toMatchObject({
        cashProgress: "unpaid",
        hasBeenFullySettled: true,
        needsSettlement: true,
        difference: 1100,
      });
    });
  });

  test("端数処理の世代を足しても、締め直すまで税額と最新の版の税は変わらない。締め直すと変わる", async () => {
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
      const taxOfLatest = async () =>
        settlementVersionSnapshot.parse((await versions(db, r.id)).at(-1)!.snapshot).taxBuckets[0].taxAmount;
      expect((await unitRow(db, r.id)).taxTotal).toBe(100);
      expect(await taxOfLatest()).toBe(100);
      await closeSettlementUnit(db, r.id, "reclosed");
      expect((await unitRow(db, r.id)).taxTotal).toBe(101);
      expect(await taxOfLatest()).toBe(101);
    });
  });

  test("伝票を消して締め直すと列の印刷調整も外れた伝票の分を落とす。交付済にして何も変えずに保存しても交付済のまま", async () => {
    await withRollback(async (db) => {
      const s = await setup(db);
      const p = await seedPurchase(db, s.c, { partnerId: s.partnerId });
      const q = await seedPurchase(db, s.c, { partnerId: s.partnerId });
      const r = await saveSettlementUnit(
        USER,
        settlementForm({ side: "payable", partnerId: s.partnerId, documentIds: [p.id, q.id] }),
        db,
      );
      const [line] = await db
        .select({ id: purchaseLines.id })
        .from(purchaseLines)
        .where(eq(purchaseLines.documentId, p.id));
      await db
        .update(settlementUnits)
        .set({ printLayout: { mergeGroups: [], lineSpecs: [{ documentId: p.id, lineId: line.id, showSpec: true }] } })
        .where(eq(settlementUnits.id, r.id));
      await deletePurchase(USER, { id: p.id, version: 1 }, db);
      expect((await unitRow(db, r.id)).printLayout).toEqual({ mergeGroups: [], lineSpecs: [] });
      await setDeliveryStatus(USER, { id: r.id, version: 2, to: "delivered" }, db);
      await saveSettlementUnit(
        USER,
        settlementForm({ side: "payable", partnerId: s.partnerId, documentIds: [q.id], id: r.id, version: 3 }),
        db,
      );
      expect(await unitRow(db, r.id)).toMatchObject({ version: 4, deliveryStatus: "delivered" });
    });
  });

  test("壊れた印刷調整は空として扱い、締め直しを止めない", async () => {
    await withRollback(async (db) => {
      const s = await setup(db);
      const p = await seedPurchase(db, s.c, { partnerId: s.partnerId });
      const r = await saveSettlementUnit(
        USER,
        settlementForm({ side: "payable", partnerId: s.partnerId, documentIds: [p.id] }),
        db,
      );
      await db
        .update(settlementUnits)
        .set({ printLayout: { mergeGroups: "broken" } })
        .where(eq(settlementUnits.id, r.id));
      await closeSettlementUnit(db, r.id, "reclosed");
      const v = await versions(db, r.id);
      expect(settlementVersionSnapshot.parse(v[1].snapshot).printLayout).toEqual({ mergeGroups: [], lineSpecs: [] });
      await saveSettlementUnit(
        USER,
        settlementForm({ side: "payable", partnerId: s.partnerId, documentIds: [p.id], id: r.id, version: 2 }),
        db,
      );
      expect((await unitRow(db, r.id)).printLayout).toEqual({ mergeGroups: [], lineSpecs: [] });
    });
  });
});
