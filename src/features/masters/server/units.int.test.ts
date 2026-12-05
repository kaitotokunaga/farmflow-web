// 責務: 単位の読み書きを実 Postgres で確かめる（ロールバックで後片付け）
import { describe, expect, it } from "vitest";

import { BusinessError, CONFLICT_MESSAGE } from "@/platform/errors";
import { withRollback } from "@/testing/with-rollback";

import { CreateUnitInput } from "../rules/unit-input";
import { createUnit, getUnit, listUnits, reorderUnits, setUnitSuspended, updateUnit } from "./units";

const USER = "44444444-4444-4444-8444-444444444444";
const create = (db: Parameters<typeof listUnits>[0], name: string) =>
  createUnit(USER, CreateUnitInput.parse({ name }), db);

describe("units", () => {
  it("作ると並び順は最大＋1で、一覧に出る", () =>
    withRollback(async (db) => {
      const before = await listUnits(db);
      const max = Math.max(-1, ...before.map((u) => u.sortOrder));
      const { id } = await create(db, "テスト単位A");
      const after = await listUnits(db);
      expect(after.at(-1)).toEqual({ id, name: "テスト単位A", sortOrder: max + 1, isSuspended: false });
      expect(await getUnit(id, db)).toEqual({ id, name: "テスト単位A", isSuspended: false, version: 1 });
    }));

  it("前後の空白だけ違う同じ名前は「同じ名前があります」", () =>
    withRollback(async (db) => {
      await create(db, "テスト単位A");
      const err = await create(db, " テスト単位A ").catch((e: unknown) => e);
      expect(err).toBeInstanceOf(BusinessError);
      expect((err as BusinessError).fieldErrors).toEqual({ name: ["同じ名前があります"] });
    }));

  it("直すとき他の行と同じ名前なら「同じ名前があります」", () =>
    withRollback(async (db) => {
      await create(db, "テスト単位A");
      const { id } = await create(db, "テスト単位B");
      const err = await updateUnit(USER, { id, version: 1, name: "テスト単位A" }, db).catch((e: unknown) => e);
      expect((err as BusinessError).fieldErrors).toEqual({ name: ["同じ名前があります"] });
    }));

  it("古い version の更新と停止は conflict で、名前は変わらない", () =>
    withRollback(async (db) => {
      const { id } = await create(db, "テスト単位A");
      await updateUnit(USER, { id, version: 1, name: "テスト単位B" }, db);
      await expect(updateUnit(USER, { id, version: 1, name: "テスト単位C" }, db)).rejects.toThrow(CONFLICT_MESSAGE);
      await expect(setUnitSuspended(USER, { id, version: 1, isSuspended: true }, db)).rejects.toThrow(CONFLICT_MESSAGE);
      expect(await getUnit(id, db)).toMatchObject({ name: "テスト単位B", isSuspended: false, version: 2 });
    }));

  it("停止すると isSuspended が true、再開で false、version が 1 ずつ上がる", () =>
    withRollback(async (db) => {
      const { id } = await create(db, "テスト単位A");
      await setUnitSuspended(USER, { id, version: 1, isSuspended: true }, db);
      expect(await getUnit(id, db)).toMatchObject({ isSuspended: true, version: 2 });
      await setUnitSuspended(USER, { id, version: 2, isSuspended: false }, db);
      expect(await getUnit(id, db)).toMatchObject({ isSuspended: false, version: 3 });
    }));

  it("並べ替えは渡した順に 0 から振り直し、version を変えない", () =>
    withRollback(async (db) => {
      const a = await create(db, "テスト単位A");
      const b = await create(db, "テスト単位B");
      await reorderUnits(USER, [b.id, a.id], db);
      const rows = (await listUnits(db)).filter((u) => u.id === a.id || u.id === b.id);
      expect(rows.map((u) => [u.name, u.sortOrder])).toEqual([
        ["テスト単位B", 0],
        ["テスト単位A", 1],
      ]);
      expect(await getUnit(a.id, db)).toMatchObject({ version: 1 });
    }));

  it("getUnit は無い id で null", () =>
    withRollback(async (db) => expect(await getUnit("55555555-5555-4555-8555-555555555555", db)).toBeNull()));
});
