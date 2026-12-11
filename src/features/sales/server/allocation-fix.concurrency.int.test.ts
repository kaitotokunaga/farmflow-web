// 責務: 仕入の明細の確定と、同じ明細への販売の保存・取消が別の接続で同時に走っても、どちらか一方の順に収まり、行き詰まらないことを実 Postgres で確かめる（設計 2026-12-11 §4.6）。
// 2 つの接続はコミットしたデータしか見ないので、種はコミットし、最後に消す（版の表は追記だけなので、消すときだけトリガーを止める）
import { and, eq, inArray, sql } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";

import { FixLineInput, fixPurchaseLine, savePurchase } from "@/features/purchases";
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
  salesDocumentVersions,
  salesLineAllocations,
  salesLines,
  specs,
  units,
} from "@/platform/db/schema";
import { lineForm, purchaseForm, seedCategory, seedPartner, USER } from "@/testing/purchase-fixtures";
import { salesForm, salesLine } from "@/testing/sales-fixtures";
import { testDatabaseUrl } from "@/testing/test-database";

import { ALLOCATION_FIXED_MESSAGE, fixedAllocationMessage } from "../rules/sales-input";
import { deleteSales } from "./delete-sales";
import { saveSales } from "./save-sales";

// 他の結合テスト（2090〜2091 年）と番号の期間が重ならない日付
const PURCHASE_DATE = "2095-01-10";
const SALES_DATE = "2095-01-20";

const url = testDatabaseUrl();
const seed = createDb(url);
const a = createDb(url);
const b = createDb(url);
const holder = createDb(url);
const created = {
  categories: [] as { categoryId: string; unitId: string; specId: string }[],
  partners: [] as string[],
};

/** 確定できる重量清算の仕入の明細（総重量 1000・清算重量 990）と得意先をコミットして作る */
async function seedLine() {
  const c = await seedCategory(seed, { pricingMode: "weight_settlement", splitInventoryBySupplier: true });
  const partnerId = await seedPartner(seed);
  const customerId = await seedPartner(seed, { isSupplier: false, isCustomer: true });
  created.categories.push(c);
  created.partners.push(partnerId, customerId);
  const p = await savePurchase(
    USER,
    purchaseForm({
      categoryId: c.categoryId,
      partnerId,
      purchaseDate: PURCHASE_DATE,
      lines: [lineForm({ specId: c.specId, pricingMode: "weight_settlement", grossQuantity: "1000", quantity: "990" })],
    }),
    seed,
  );
  const [l] = await seed.select({ id: purchaseLines.id }).from(purchaseLines).where(eq(purchaseLines.documentId, p.id));
  const sale = (db: Db) =>
    saveSales(
      USER,
      salesForm({
        customerId,
        salesDate: SALES_DATE,
        lines: [
          salesLine({
            categoryId: c.categoryId,
            specId: c.specId,
            quantity: "300",
            allocations: [{ purchaseLineId: l.id, quantity: "300" }],
          }),
        ],
      }),
      db,
    );
  const fix = (db: Db) => fixPurchaseLine(USER, FixLineInput.parse({ documentId: p.id, version: 1, lineId: l.id }), db);
  return { lineId: l.id, documentNumber: p.documentNumber, sale, fix };
}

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

/**
 * 仕入の明細を別の接続で for update で押さえたまま first・second の順に走らせ、2 つとも待ってから離す。
 * 待つ順に明細のロックが渡るので、first が先に通る（どちらが先でも試せる）
 */
async function race<T, U>(lineId: string, first: () => Promise<T>, second: () => Promise<U>) {
  let release!: () => void;
  const released = new Promise<void>((r) => (release = r));
  let locked!: () => void;
  const isLocked = new Promise<void>((r) => (locked = r));
  const hold = holder.transaction(async (tx) => {
    await tx.select({ id: purchaseLines.id }).from(purchaseLines).where(eq(purchaseLines.id, lineId)).for("update");
    locked();
    await released;
  });
  await isLocked;
  const p1 = settle(first());
  await waitForWaiters(1);
  const p2 = settle(second());
  await waitForWaiters(2);
  release();
  await hold;
  return [await p1, await p2] as const;
}

const fixedAt = async (lineId: string) =>
  (await seed.select({ fixedAt: purchaseLines.fixedAt }).from(purchaseLines).where(eq(purchaseLines.id, lineId)))[0]
    .fixedAt;
const allocationsTo = (lineId: string) =>
  seed
    .select({ id: salesLineAllocations.id })
    .from(salesLineAllocations)
    .innerJoin(salesLines, eq(salesLines.id, salesLineAllocations.salesLineId))
    .innerJoin(salesDocuments, eq(salesDocuments.id, salesLines.documentId))
    .where(and(eq(salesLineAllocations.purchaseLineId, lineId), sql`${salesDocuments.voidedAt} IS NULL`));

afterAll(async () => {
  try {
    await seed.transaction(async (tx) => {
      await tx.execute(sql`SET LOCAL session_replication_role = replica`);
      const specIds = created.categories.map((c) => c.specId);
      const categoryIds = created.categories.map((c) => c.categoryId);
      const salesIds = (
        await tx
          .select({ id: salesDocuments.id })
          .from(salesDocuments)
          .where(inArray(salesDocuments.customerId, created.partners))
      ).map((r) => r.id);
      const purchaseIds = (
        await tx
          .select({ id: purchaseDocuments.id })
          .from(purchaseDocuments)
          .where(inArray(purchaseDocuments.partnerId, created.partners))
      ).map((r) => r.id);
      if (salesIds.length > 0) {
        const lineIds = (
          await tx.select({ id: salesLines.id }).from(salesLines).where(inArray(salesLines.documentId, salesIds))
        ).map((r) => r.id);
        if (lineIds.length > 0)
          await tx.delete(salesLineAllocations).where(inArray(salesLineAllocations.salesLineId, lineIds));
        await tx.delete(salesLines).where(inArray(salesLines.documentId, salesIds));
        await tx.delete(salesDocumentVersions).where(inArray(salesDocumentVersions.documentId, salesIds));
        await tx.delete(salesDocuments).where(inArray(salesDocuments.id, salesIds));
      }
      if (purchaseIds.length > 0) {
        await tx.delete(purchaseLines).where(inArray(purchaseLines.documentId, purchaseIds));
        await tx.delete(purchaseDocumentVersions).where(inArray(purchaseDocumentVersions.documentId, purchaseIds));
        await tx.delete(purchaseDocuments).where(inArray(purchaseDocuments.id, purchaseIds));
      }
      if (specIds.length > 0) {
        await tx.delete(specs).where(inArray(specs.id, specIds));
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
      await tx.delete(numberSequences).where(eq(numberSequences.period, "209501"));
    });
  } finally {
    await Promise.all([seed, a, b, holder].map((db) => db.$client.end()));
  }
});

describe("確定と販売の保存・取消が同時に走る（設計 2026-12-11 §4.6）", () => {
  it("確定が先: 確定は通り、同じ明細への新しい紐づけの保存は確定の文言で拒まれる", async () => {
    const s = await seedLine();
    const [fix, sale] = await race(
      s.lineId,
      () => s.fix(a),
      () => s.sale(b),
    );
    expect(fix.ok).toBe(true);
    expect(sale.ok ? null : sale.error.message).toBe(ALLOCATION_FIXED_MESSAGE);
    expect(await fixedAt(s.lineId)).not.toBeNull();
    expect(await allocationsTo(s.lineId)).toEqual([]);
  });

  it("販売が先: 紐づけは保存され、そのあと確定も通る（紐づけは残る）", async () => {
    const s = await seedLine();
    const [sale, fix] = await race(
      s.lineId,
      () => s.sale(b),
      () => s.fix(a),
    );
    expect(sale.ok).toBe(true);
    expect(fix.ok).toBe(true);
    expect(await fixedAt(s.lineId)).not.toBeNull();
    expect(await allocationsTo(s.lineId)).toHaveLength(1);
  });

  it("販売の取消と確定は行き詰まらない: 取消が先なら両方通り、確定が先なら取消は確定の文言で拒まれる", async () => {
    const first = await seedLine();
    const voidFirst = await first.sale(seed);
    const [voided, fixed] = await race(
      first.lineId,
      () => deleteSales(USER, { id: voidFirst.id, version: 1 }, b),
      () => first.fix(a),
    );
    expect([voided.ok, fixed.ok]).toEqual([true, true]);
    expect(await allocationsTo(first.lineId)).toEqual([]);

    const second = await seedLine();
    const kept = await second.sale(seed);
    const [fixed2, voided2] = await race(
      second.lineId,
      () => second.fix(a),
      () => deleteSales(USER, { id: kept.id, version: 1 }, b),
    );
    expect(fixed2.ok).toBe(true);
    expect(voided2.ok ? null : voided2.error.message).toBe(fixedAllocationMessage(second.documentNumber));
    expect(await allocationsTo(second.lineId)).toHaveLength(1);
  });
});
