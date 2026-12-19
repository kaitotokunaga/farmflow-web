// 責務: バックアップの履歴を新しい順に読めることを実 Postgres で確かめる（ロールバックで後片付け）
import { describe, expect, it } from "vitest";

import { backupHistory } from "@/platform/db/schema";
import { withRollback } from "@/testing/with-rollback";

import { listBackupHistory } from "./history";

describe("listBackupHistory", () => {
  it("started_at の新しい順", () =>
    withRollback(async (db) => {
      // ほかの行より新しくなるよう先の日時で入れる
      await db.insert(backupHistory).values([
        { startedAt: new Date("2099-01-01T00:00:00Z"), status: "succeeded", fileName: "old.dump", schemaVersion: "x" },
        {
          startedAt: new Date("2099-01-02T00:00:00Z"),
          status: "failed",
          fileName: "new.dump",
          errorMessage: "接続できません",
          schemaVersion: "x",
        },
      ]);
      const rows = await listBackupHistory(db);
      expect(rows.slice(0, 2)).toEqual([
        {
          id: expect.any(String),
          startedAt: new Date("2099-01-02T00:00:00Z"),
          status: "failed",
          fileName: "new.dump",
          errorMessage: "接続できません",
        },
        {
          id: expect.any(String),
          startedAt: new Date("2099-01-01T00:00:00Z"),
          status: "succeeded",
          fileName: "old.dump",
          errorMessage: null,
        },
      ]);
    }));
});
