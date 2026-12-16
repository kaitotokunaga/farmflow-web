// 責務: 同じ仕入を 2 つの支払の作成が別の接続で同時に入れても、片方だけが通ること（設計 §6.8）と、請求／支払の段のロックの読み直し（§5.5）・同じ組の相殺の同時の選択（Review Focus 2）を実 Postgres で確かめる。
// 2 つの接続はコミットしたデータしか見ないので、種はコミットし、最後に消す（版の表は追記だけなので、消すときだけトリガーを止める）。
// 日付は他のテストが使わない 2097 年（相殺の同時の選択は計画どおり 2099 年）。コミットした採番が残ると他のテストの -001 が崩れるので、2097・2099 年の採番の行も消す
import { and, eq, inArray, like, or, sql } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";

import { createDb, type Db } from "@/platform/db/client";
import {
  carryovers,
  itemCategories,
  items,
  numberSequences,
  offsetGenerations,
  offsets,
  partners,
  purchaseDocuments,
  purchaseDocumentVersions,
  purchaseLines,
  settlementUnits,
  settlementUnitVersions,
  specs,
  units,
} from "@/platform/db/schema";
import { CONFLICT_MESSAGE } from "@/platform/errors";
import { runInTransaction } from "@/platform/tx/run-in-transaction";
import { seedCategory, seedPartner, USER } from "@/testing/purchase-fixtures";
import { seedOffset, seedPurchase, settlementForm } from "@/testing/settlement-fixtures";
import { testDatabaseUrl } from "@/testing/test-database";

import { SelectOffsetsInput } from "../rules/offsets";
import { SELECTION_CHANGED_MESSAGE } from "../rules/settlement-input";
import { saveSettlementUnit } from "./save-settlement-unit";
import { selectOffsets } from "./select-offsets";
import { lockSettlementScope } from "./settlement-scope";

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
      if (created.partners.length > 0) {
        const offsetIds = (
          await tx.select({ id: offsets.id }).from(offsets).where(inArray(offsets.partnerId, created.partners))
        ).map((r) => r.id);
        if (offsetIds.length > 0) {
          await tx.delete(offsetGenerations).where(inArray(offsetGenerations.offsetId, offsetIds));
          await tx.delete(offsets).where(inArray(offsets.id, offsetIds));
        }
        await tx.delete(carryovers).where(inArray(carryovers.partnerId, created.partners));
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
      await tx
        .delete(numberSequences)
        .where(or(like(numberSequences.period, "2097%"), like(numberSequences.period, "2099%")));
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

describe("請求／支払の段のロック（lockSettlementScope。設計 §5.5）", () => {
  /** holder が請求 R を押さえている間に別の接続で lockSettlementScope([R]) を待たせ、holder が add をしてコミットしてから離す */
  async function lockWhileAdding(add: (tx: Db, partnerId: string, r: string) => Promise<unknown>) {
    const partnerId = await seedPartner(seed, { isCustomer: true });
    created.partners.push(partnerId);
    const { id: r } = await saveSettlementUnit(
      USER,
      settlementForm({ side: "receivable", partnerId, issueDate: "2097-01-31" }),
      seed,
    );
    let release!: () => void;
    const released = new Promise<void>((res) => (release = res));
    let locked!: () => void;
    const isLocked = new Promise<void>((res) => (locked = res));
    const hold = holder.transaction(async (tx) => {
      await tx.select({ id: settlementUnits.id }).from(settlementUnits).where(eq(settlementUnits.id, r)).for("update");
      locked();
      await released;
      await add(tx, partnerId, r);
    });
    await isLocked;
    const waiting = settle(runInTransaction(a, USER, (tx) => lockSettlementScope(tx, [r])));
    await waitForWaiters(1);
    release();
    await hold;
    return waiting;
  }

  it("ロックを待つ間に成分が増えたら衝突（増えた相手をロックせずに通さない）", async () => {
    const result = await lockWhileAdding(async (tx, partnerId, r) => {
      const p = (
        await saveSettlementUnit(USER, settlementForm({ side: "payable", partnerId, issueDate: "2097-01-31" }), tx)
      ).id;
      await seedOffset(tx, { partnerId, receivableUnitId: r, payableUnitId: p, amount: 0, offsetDate: "2097-02-10" });
    });
    expect(result.ok ? null : result.error.message).toBe(CONFLICT_MESSAGE);
  });

  it("ロックを待つ間に種の繰越の隣が増えたら衝突", async () => {
    const result = await lockWhileAdding(async (tx, partnerId, r) => {
      const x = (
        await saveSettlementUnit(USER, settlementForm({ side: "receivable", partnerId, issueDate: "2097-01-31" }), tx)
      ).id;
      await tx.insert(carryovers).values({
        partnerId,
        side: "receivable",
        fromUnitId: x,
        toUnitId: r,
        amount: 100,
        carryoverDate: "2097-02-10",
      });
    });
    expect(result.ok ? null : result.error.message).toBe(CONFLICT_MESSAGE);
  });
});

describe("同じ組の相殺の同時の選択（Review Focus 2）", () => {
  /** 行を別の接続で for update で押さえたまま first・second の順に走らせ、2 つとも待ってから離す（待つ順にロックが渡る） */
  async function race<T, U>(lock: (tx: Db) => Promise<unknown>, first: () => Promise<T>, second: () => Promise<U>) {
    let release!: () => void;
    const released = new Promise<void>((r) => (release = r));
    let locked!: () => void;
    const isLocked = new Promise<void>((r) => (locked = r));
    const hold = holder.transaction(async (tx) => {
      await lock(tx);
      locked();
      await released;
    });
    await isLocked;
    // 待ちの確かめで落ちてもロックを離す（離さないと hold が残り、後のテストが止まる）
    const [p1, p2] = await (async () => {
      const p1 = settle(first());
      await waitForWaiters(1);
      const p2 = settle(second());
      await waitForWaiters(2);
      return [p1, p2] as const;
    })().finally(async () => {
      release();
      await hold;
    });
    return [await p1, await p2] as const;
  }
  const lockUnit = (id: string) => (tx: Db) =>
    tx.select({ id: settlementUnits.id }).from(settlementUnits).where(eq(settlementUnits.id, id)).for("update");

  it("R の詳細で [P] と P の詳細で [R] を同時: 片方だけ通り、後は衝突。取り消していない R–P の相殺は 1 本", async () => {
    const partnerId = await seedPartner(seed, { isCustomer: true });
    created.partners.push(partnerId);
    const unit = async (side: "receivable" | "payable", amount: number) => {
      const { id } = await saveSettlementUnit(USER, settlementForm({ side, partnerId, issueDate: "2099-01-31" }), seed);
      // 相殺上限を 0 より大きくする（伝票を作らずに清算額の列だけ入れる）
      await seed
        .update(settlementUnits)
        .set({ clearingAmount: amount, targetAmount: amount, difference: amount })
        .where(eq(settlementUnits.id, id));
      return id;
    };
    const r = await unit("receivable", 10000);
    const p = await unit("payable", 4000);
    const choose = (db: Db, unitId: string, side: "receivable" | "payable", picked: string) => () =>
      selectOffsets(
        USER,
        SelectOffsetsInput.parse({ unitId, side, version: 1, picked: [picked], memo: null, seenOffsetIds: [] }),
        "2098-03-01",
        db,
      );

    const [r1, r2] = await race(lockUnit([r, p].sort()[0]), choose(a, r, "receivable", p), choose(b, p, "payable", r));

    expect(r1.ok ? null : r1.error.message).toBeNull();
    expect(r2.ok ? null : r2.error.message).toBe(CONFLICT_MESSAGE);
    const live = await seed
      .select({ id: offsets.id })
      .from(offsets)
      .where(and(eq(offsets.receivableUnitId, r), eq(offsets.payableUnitId, p), eq(offsets.cancelled, false)));
    expect(live).toHaveLength(1);
  });
});
