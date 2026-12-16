// 責務: 自動作成が、同じ伝票を取る別の操作（自動作成・手の保存・仕入の仕入先の変更）と同時に走っても、伝票は 1 つの請求／支払にだけ入り、空の請求／支払を作らないことを実 Postgres で確かめる（設計 §7・§6.8）。
// 2 つの接続はコミットしたデータしか見ないので、種はコミットし、最後に消す（版の表は追記だけなので、消すときだけトリガーを止める）。
// 日付は他のテストが使わない 2096 年。コミットした採番が残ると他のテストの -001 が崩れるので、2096 年の採番の行も消す
import { eq, inArray, like, sql } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";

import type { DateOnly } from "@/core/primitives";
import { savePurchase } from "@/features/purchases";
import { createDb, type Db } from "@/platform/db/client";
import {
  itemCategories,
  items,
  numberSequences,
  partners,
  purchaseDocuments,
  purchaseDocumentVersions,
  purchaseLines,
  salesDocuments,
  salesLines,
  settlementUnits,
  settlementUnitVersions,
  specs,
  units,
} from "@/platform/db/schema";
import { insertSale, lineForm, purchaseForm, seedCategory, seedPartner, USER } from "@/testing/purchase-fixtures";
import { seedPurchase, settlementForm } from "@/testing/settlement-fixtures";
import { testDatabaseUrl } from "@/testing/test-database";

import { AutoCreateInput } from "../rules/auto-create";
import { SELECTION_CHANGED_MESSAGE } from "../rules/settlement-input";
import { autoCreateSettlementUnits } from "./auto-create-settlement-units";
import { saveSettlementUnit } from "./save-settlement-unit";

const TODAY = "2096-02-10" as DateOnly;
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

/** 伝票を別の接続で押さえたまま、first・second の順に走らせ、2 つとも待ってから離す */
async function race<A, B>(
  table: typeof salesDocuments | typeof purchaseDocuments,
  id: string,
  first: () => Promise<A>,
  second: () => Promise<B>,
) {
  let release!: () => void;
  const released = new Promise<void>((r) => (release = r));
  let locked!: () => void;
  const isLocked = new Promise<void>((r) => (locked = r));
  const hold = holder.transaction(async (tx) => {
    await tx.select({ id: table.id }).from(table).where(eq(table.id, id)).for("update");
    locked();
    await released;
  });
  await isLocked;
  const r1 = settle(first());
  await waitForWaiters(1);
  const r2 = settle(second());
  await waitForWaiters(2);
  release();
  await hold;
  return [await r1, await r2] as const;
}

async function setupSale() {
  const c = await seedCategory(seed);
  const customerId = await seedPartner(seed, { isCustomer: true, isSupplier: false });
  created.categories.push(c);
  created.partners.push(customerId);
  const documentNumber = `ACC-${crypto.randomUUID().slice(0, 8)}`;
  await insertSale(seed, { documentNumber, salesDate: "2096-01-10", customerId }, [
    { specId: c.specId, sourcePartnerId: null, quantity: "10" },
  ]);
  const [s] = await seed
    .select({ id: salesDocuments.id })
    .from(salesDocuments)
    .where(eq(salesDocuments.documentNumber, documentNumber));
  return { c, customerId, saleId: s.id };
}

const autoCreate = (db: Db, side: "receivable" | "payable", partnerId: string, categoryId: string) =>
  autoCreateSettlementUnits(
    USER,
    AutoCreateInput.parse({
      side,
      from: "2096-01-01",
      to: "2096-01-31",
      selections: [{ partnerId, categoryIds: [categoryId] }],
    }),
    TODAY,
    db,
  );

const unitsOf = (partnerId: string) =>
  seed.select().from(settlementUnits).where(eq(settlementUnits.partnerId, partnerId));
const saleUnit = async (id: string) =>
  (await seed.select({ u: salesDocuments.settlementUnitId }).from(salesDocuments).where(eq(salesDocuments.id, id)))[0]
    .u;

afterAll(async () => {
  try {
    await seed.transaction(async (tx) => {
      await tx.execute(sql`SET LOCAL session_replication_role = replica`);
      const ids = async (
        t: typeof salesDocuments | typeof purchaseDocuments,
        col: typeof salesDocuments.customerId | typeof purchaseDocuments.partnerId,
      ) => (await tx.select({ id: t.id }).from(t).where(inArray(col, created.partners))).map((r) => r.id);
      const saleIds = await ids(salesDocuments, salesDocuments.customerId);
      const purchaseIds = await ids(purchaseDocuments, purchaseDocuments.partnerId);
      const unitIds = (
        await tx
          .select({ id: settlementUnits.id })
          .from(settlementUnits)
          .where(inArray(settlementUnits.partnerId, created.partners))
      ).map((r) => r.id);
      if (saleIds.length > 0) {
        await tx.delete(salesLines).where(inArray(salesLines.documentId, saleIds));
        await tx.delete(salesDocuments).where(inArray(salesDocuments.id, saleIds));
      }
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
      await tx.delete(numberSequences).where(like(numberSequences.period, "2096%"));
    });
  } finally {
    await Promise.all([seed, a, b, holder].map((db) => db.$client.end()));
  }
});

describe("自動作成と同時の操作（設計 §7・§6.8）", () => {
  it("同じ入力の自動作成を 2 つ同時に: 請求は 1 件だけ、もう片方は 0 件（空の請求は無い）", async () => {
    const s = await setupSale();
    const [r1, r2] = await race(
      salesDocuments,
      s.saleId,
      () => autoCreate(a, "receivable", s.customerId, s.c.categoryId),
      () => autoCreate(b, "receivable", s.customerId, s.c.categoryId),
    );
    expect([r1.ok && r1.value, r2.ok && r2.value]).toEqual([
      { createdCount: 1, importedCount: 0 },
      { createdCount: 0, importedCount: 0 },
    ]);
    const us = await unitsOf(s.customerId);
    expect(us).toHaveLength(1);
    expect(await saleUnit(s.saleId)).toBe(us[0].id);
  });

  it("手の保存が先なら自動作成は 0 件", async () => {
    const s = await setupSale();
    const [r1, r2] = await race(
      salesDocuments,
      s.saleId,
      () =>
        saveSettlementUnit(
          USER,
          settlementForm({ side: "receivable", partnerId: s.customerId, issueDate: TODAY, documentIds: [s.saleId] }),
          a,
        ),
      () => autoCreate(b, "receivable", s.customerId, s.c.categoryId),
    );
    expect(r1.ok).toBe(true);
    expect(r2.ok && r2.value).toEqual({ createdCount: 0, importedCount: 0 });
    const us = await unitsOf(s.customerId);
    expect(us).toHaveLength(1);
    expect(await saleUnit(s.saleId)).toBe(r1.ok ? r1.value.id : null);
  });

  it("自動作成が先なら手の保存は選び直しの文言で拒まれる", async () => {
    const s = await setupSale();
    const [r1, r2] = await race(
      salesDocuments,
      s.saleId,
      () => autoCreate(a, "receivable", s.customerId, s.c.categoryId),
      () =>
        saveSettlementUnit(
          USER,
          settlementForm({ side: "receivable", partnerId: s.customerId, issueDate: TODAY, documentIds: [s.saleId] }),
          b,
        ),
    );
    expect(r1.ok && r1.value).toEqual({ createdCount: 1, importedCount: 0 });
    expect(r2.ok ? null : r2.error.message).toBe(SELECTION_CHANGED_MESSAGE);
    const us = await unitsOf(s.customerId);
    expect(us).toHaveLength(1);
    expect(await saleUnit(s.saleId)).toBe(us[0].id);
  });

  it("仕入の仕入先を S → T に変える保存が先にロックを取れば、S を選んだ自動作成に仕入は入らない（0 件）", async () => {
    const c = await seedCategory(seed);
    const S = await seedPartner(seed);
    const T = await seedPartner(seed);
    created.categories.push(c);
    created.partners.push(S, T);
    const p = await seedPurchase(seed, c, { partnerId: S, date: "2096-01-10" });
    const [r1, r2] = await race(
      purchaseDocuments,
      p.id,
      () =>
        savePurchase(
          USER,
          purchaseForm({
            id: p.id,
            version: 1,
            categoryId: c.categoryId,
            partnerId: T,
            purchaseDate: "2096-01-10",
            lines: [lineForm({ specId: c.specId })],
          }),
          a,
        ),
      () => autoCreate(b, "payable", S, c.categoryId),
    );
    expect(r1.ok).toBe(true);
    expect(r2.ok && r2.value).toEqual({ createdCount: 0, importedCount: 0 });
    expect(await unitsOf(S)).toEqual([]);
    const [doc] = await seed
      .select({ partnerId: purchaseDocuments.partnerId, unitId: purchaseDocuments.settlementUnitId })
      .from(purchaseDocuments)
      .where(eq(purchaseDocuments.id, p.id));
    expect(doc).toEqual({ partnerId: T, unitId: null });
  });
});
