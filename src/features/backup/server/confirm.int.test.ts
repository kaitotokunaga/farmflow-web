// 責務: 保存の知らせで、自分の「受け取りを確認できませんでした。」の行だけが成功になることを実 Postgres で確かめる（ロールバックで後片付け）
import { randomUUID } from "node:crypto";

import { eq } from "drizzle-orm";
import { expect, it } from "vitest";

import type { Db } from "@/platform/db/client";
import { backupHistory } from "@/platform/db/schema";
import { withRollback } from "@/testing/with-rollback";

import { UNCONFIRMED_MESSAGE } from "../rules/unconfirmed";
import { confirmBackupSaved } from "./confirm";

const me = randomUUID();

async function insert(db: Db, values: { createdBy: string; errorMessage: string }) {
  const [row] = await db
    .insert(backupHistory)
    .values({ startedAt: new Date(), status: "failed", fileName: "x.dump", schemaVersion: "x", ...values })
    .returning({ id: backupHistory.id });
  return row.id;
}

async function get(db: Db, id: string) {
  const [row] = await db
    .select({ status: backupHistory.status, errorMessage: backupHistory.errorMessage })
    .from(backupHistory)
    .where(eq(backupHistory.id, id));
  return row;
}

it("自分の確認できない行は成功になり、二度目は変わらない", () =>
  withRollback(async (db) => {
    const id = await insert(db, { createdBy: me, errorMessage: UNCONFIRMED_MESSAGE });
    await confirmBackupSaved(db, me, id);
    expect(await get(db, id)).toEqual({ status: "succeeded", errorMessage: null });
    await confirmBackupSaved(db, me, id);
    expect(await get(db, id)).toEqual({ status: "succeeded", errorMessage: null });
  }));

it("他人の行は変わらない", () =>
  withRollback(async (db) => {
    const id = await insert(db, { createdBy: randomUUID(), errorMessage: UNCONFIRMED_MESSAGE });
    await confirmBackupSaved(db, me, id);
    expect(await get(db, id)).toEqual({ status: "failed", errorMessage: UNCONFIRMED_MESSAGE });
  }));

it("読みの途中で失敗した行は変わらない", () =>
  withRollback(async (db) => {
    const id = await insert(db, { createdBy: me, errorMessage: 'relation "no_such_table" does not exist' });
    await confirmBackupSaved(db, me, id);
    expect(await get(db, id)).toEqual({ status: "failed", errorMessage: 'relation "no_such_table" does not exist' });
  }));

it("無い id は何もしない", () =>
  withRollback(async (db) => {
    await expect(confirmBackupSaved(db, me, randomUUID())).resolves.toBeUndefined();
  }));
