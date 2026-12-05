// 責務: 単位マスタの読み書き（一覧・詳細・作る・直す・停止／再開・並べ替え）
import "server-only";

import { asc, eq, sql } from "drizzle-orm";

import { getDb, type Db } from "@/platform/db/client";
import { units } from "@/platform/db/schema";
import { runInTransaction } from "@/platform/tx/run-in-transaction";
import { bumpVersion } from "@/platform/tx/version";

import type { SetSuspendedInput } from "../rules/master-input";
import type { CreateUnitInput, UpdateUnitInput } from "../rules/unit-input";
import { duplicateName, guardUnique } from "./guard-unique";

type UnitRow = typeof units.$inferSelect;
export type UnitListItem = Pick<UnitRow, "id" | "name" | "sortOrder" | "isSuspended">;
export type UnitDetail = Pick<UnitRow, "id" | "name" | "isSuspended" | "version">;

const guardName = <T>(run: () => Promise<T>) => guardUnique(duplicateName("units_name_key"), run);

/** 停止中も返す（一覧に「（停止）」と出す。WinUI 版と同じ） */
export async function listUnits(db: Db = getDb()): Promise<UnitListItem[]> {
  return db
    .select({ id: units.id, name: units.name, sortOrder: units.sortOrder, isSuspended: units.isSuspended })
    .from(units)
    .orderBy(asc(units.sortOrder), asc(units.name));
}

export async function getUnit(id: string, db: Db = getDb()): Promise<UnitDetail | null> {
  const [row] = await db
    .select({ id: units.id, name: units.name, isSuspended: units.isSuspended, version: units.version })
    .from(units)
    .where(eq(units.id, id));
  return row ?? null;
}

/** 並び順は今の最大＋1（0 件なら 0） */
export async function createUnit(userId: string, input: CreateUnitInput, db: Db = getDb()): Promise<{ id: string }> {
  return guardName(() =>
    runInTransaction(db, userId, async (tx) => {
      const [row] = await tx
        .insert(units)
        .values({ name: input.name, sortOrder: sql`(select coalesce(max(${units.sortOrder}), -1) + 1 from ${units})` })
        .returning({ id: units.id });
      return row;
    }),
  );
}

export async function updateUnit(userId: string, input: UpdateUnitInput, db: Db = getDb()): Promise<void> {
  await guardName(() =>
    runInTransaction(db, userId, async (tx) => {
      await bumpVersion(tx, units, input.id, input.version);
      await tx.update(units).set({ name: input.name }).where(eq(units.id, input.id));
    }),
  );
}

export async function setUnitSuspended(userId: string, input: SetSuspendedInput, db: Db = getDb()): Promise<void> {
  await runInTransaction(db, userId, async (tx) => {
    await bumpVersion(tx, units, input.id, input.version);
    await tx.update(units).set({ isSuspended: input.isSuspended }).where(eq(units.id, input.id));
  });
}

/** 渡した順に並び順を 0 から振り直す。詳細の編集とぶつからないよう version は見ず上げない（設計 §4.3） */
export async function reorderUnits(userId: string, ids: string[], db: Db = getDb()): Promise<void> {
  await runInTransaction(db, userId, async (tx) => {
    for (const [i, id] of ids.entries()) await tx.update(units).set({ sortOrder: i }).where(eq(units.id, id));
  });
}
