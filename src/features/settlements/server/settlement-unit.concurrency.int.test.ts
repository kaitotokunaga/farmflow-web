// 責務: 同じ仕入を 2 つの支払の作成が別の接続で同時に入れても、片方だけが通ることを実 Postgres で確かめる（設計 §6.8）。
// 2 つの接続はコミットしたデータしか見ないので、種はコミットし、最後に消す（版の表は追記だけなので、消すときだけトリガーを止める）。
// 日付は他のテストが使わない 2097 年。コミットした採番が残ると他のテストの -001 が崩れるので、2097 年の採番の行も消す
import { eq, inArray, like, sql } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";

import { createDb } from "@/platform/db/client";
import {
  itemCategories,
  items,
  numberSequences,
  partners,
  purchaseDocuments,
  purchaseDocumentVersions,
  purchaseLines,
  settlementUnits,
  settlementUnitVersions,
  specs,
  units,
} from "@/platform/db/schema";
import { seedCategory, seedPartner, USER } from "@/testing/purchase-fixtures";
import { seedPurchase, settlementForm } from "@/testing/settlement-fixtures";
import { testDatabaseUrl } from "@/testing/test-database";

import { SELECTION_CHANGED_MESSAGE } from "../rules/settlement-input";
import { saveSettlementUnit } from "./save-settlement-unit";

const url = testDatabaseUrl();
const seed = createDb(url);
const a = createDb(url);
const b = createDb(url);
const holder = createDb(url);
const created = {
  categories: [] as { categoryId: string; unitId: string; specId: string }[],
  partners: [] as string[],
};

const settle = <T>(p: Promise<T>) =>
  p.then(
    (value) => ({ ok: true as const, value }),
    (error: unknown) => ({ ok: false as const, error: error as Error }),
  );

/** ロックを待っている接続が n 個になるまで待つ */
async function waitForWaiters(n: number) {
  for (let i = 0; i < 500; i++) {
    const [{ count }] = await seed.execute<{ count: number }>(
      sql`SELECT count(*)::int AS count FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`,
    );
    if (count >= n) return;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error(`ロックを待つ接続が ${n} 個にならない`);
}

afterAll(async () => {
  try {
    await seed.transaction(async (tx) => {
      await tx.execute(sql`SET LOCAL session_replication_role = replica`);
      const purchaseIds = (
        await tx
          .select({ id: purchaseDocuments.id })
          .from(purchaseDocuments)
          .where(inArray(purchaseDocuments.partnerId, created.partners))
      ).map((r) => r.id);
      const unitIds = (
        await tx
          .select({ id: settlementUnits.id })
          .from(settlementUnits)
          .where(inArray(settlementUnits.partnerId, created.partners))
      ).map((r) => r.id);
      if (purchaseIds.length > 0) {
        await tx.delete(purchaseLines).where(inArray(purchaseLines.documentId, purchaseIds));
        await tx.delete(purchaseDocumentVersions).where(inArray(purchaseDocumentVersions.documentId, purchaseIds));
        await tx.delete(purchaseDocuments).where(inArray(purchaseDocuments.id, purchaseIds));
      }
      if (unitIds.length > 0) {
        await tx.delete(settlementUnitVersions).where(inArray(settlementUnitVersions.unitId, unitIds));
        await tx.delete(settlementUnits).where(inArray(settlementUnits.id, unitIds));
      }
      const categoryIds = created.categories.map((c) => c.categoryId);
      if (categoryIds.length > 0) {
        await tx.delete(specs).where(
          inArray(
            specs.id,
            created.categories.map((c) => c.specId),
          ),
        );
        await tx.delete(items).where(inArray(items.categoryId, categoryIds));
        await tx.delete(units).where(
          inArray(
            units.id,
            created.categories.map((c) => c.unitId),
          ),
        );
        await tx.delete(itemCategories).where(inArray(itemCategories.id, categoryIds));
      }
      if (created.partners.length > 0) await tx.delete(partners).where(inArray(partners.id, created.partners));
      await tx.delete(numberSequences).where(like(numberSequences.period, "2097%"));
    });
  } finally {
    await Promise.all([seed, a, b, holder].map((db) => db.$client.end()));
  }
});

describe("同じ仕入を 2 つの支払に同時に入れる（設計 §6.8）", () => {
  it("片方は通り、もう片方は選び直しの文言で拒まれ、仕入の所属は 1 つ", async () => {
    const c = await seedCategory(seed);
    const partnerId = await seedPartner(seed);
    created.categories.push(c);
    created.partners.push(partnerId);
    const p = await seedPurchase(seed, c, { partnerId, date: "2097-01-10" });
    const create = (db: typeof a) =>
      saveSettlementUnit(
        USER,
        settlementForm({ side: "payable", partnerId, issueDate: "2097-01-31", documentIds: [p.id] }),
        db,
      );

    // 仕入を別の接続で押さえたまま a・b の順に走らせ、2 つとも待ってから離す
    let release!: () => void;
    const released = new Promise<void>((r) => (release = r));
    let locked!: () => void;
    const isLocked = new Promise<void>((r) => (locked = r));
    const hold = holder.transaction(async (tx) => {
      await tx
        .select({ id: purchaseDocuments.id })
        .from(purchaseDocuments)
        .where(eq(purchaseDocuments.id, p.id))
        .for("update");
      locked();
      await released;
    });
    await isLocked;
    const first = settle(create(a));
    await waitForWaiters(1);
    const second = settle(create(b));
    await waitForWaiters(2);
    release();
    await hold;
    const [r1, r2] = [await first, await second];

    expect(r1.ok).toBe(true);
    expect(r2.ok ? null : r2.error.message).toBe(SELECTION_CHANGED_MESSAGE);
    const [doc] = await seed
      .select({ unitId: purchaseDocuments.settlementUnitId })
      .from(purchaseDocuments)
      .where(eq(purchaseDocuments.id, p.id));
    expect(doc.unitId).toBe(r1.ok ? r1.value.id : null);
    const unitsOfPartner = await seed.select().from(settlementUnits).where(eq(settlementUnits.partnerId, partnerId));
    expect(unitsOfPartner).toHaveLength(1);
  });
});
