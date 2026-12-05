// 責務: 税率区分と消費税率の世代の読み書きを実 Postgres で確かめる（種まきの 3 区分を前提にする）
import { describe, expect, it } from "vitest";

import type { Db } from "@/platform/db/client";
import { BusinessError, CONFLICT_MESSAGE } from "@/platform/errors";
import { withRollback } from "@/testing/with-rollback";

import {
  addTaxRate,
  createTaxCategory,
  getTaxCategory,
  listTaxCategories,
  removeTaxRate,
  updateTaxCategory,
  updateTaxRate,
} from "./tax-categories";

const USER = "44444444-4444-4444-8444-444444444444";
const TODAY = "2026-12-05";
const NON_TAXABLE = "12121212-1212-1212-1212-121212121201";
const REDUCED = "12121212-1212-1212-1212-121212121202";

const fail = (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e: unknown) => e as BusinessError,
  );

async function newCategory(db: Db, name = "テスト税A") {
  const { id } = await createTaxCategory(USER, { name, isZeroRate: false }, db);
  return id;
}

async function withRate(db: Db) {
  const id = await newCategory(db);
  await addTaxRate(USER, { taxCategoryId: id, categoryVersion: 1, ratePercent: "8", effectiveFrom: "2019-10-01" }, db);
  await addTaxRate(
    USER,
    { taxCategoryId: id, categoryVersion: 2, ratePercent: "12.5", effectiveFrom: "2100-01-01" },
    db,
  );
  return id;
}

describe("税率区分", () => {
  it("作ると並び順は最大＋1で、一覧の下に適用中の文言", () =>
    withRollback(async (db) => {
      const id = await newCategory(db);
      const list = await listTaxCategories(TODAY, db);
      expect(list.at(-1)).toEqual({ id, name: "テスト税A", isSuspended: false, subtitle: "適用中の税率なし" });
      expect(list.find((c) => c.id === NON_TAXABLE)?.subtitle).toBe("税率0%");
    }));

  it("名前の重複は「同じ名前があります」", () =>
    withRollback(async (db) => {
      const e = await fail(createTaxCategory(USER, { name: "軽減税率", isZeroRate: false }, db));
      expect(e?.fieldErrors).toEqual({ name: ["同じ名前があります"] });
    }));

  it("世代のある区分は税率0%にできない", () =>
    withRollback(async (db) => {
      const id = await withRate(db);
      const e = await fail(updateTaxCategory(USER, { id, version: 3, name: "テスト税A", isZeroRate: true }, db));
      expect(e?.code).toBe("rule_violation");
      expect(e?.message).toBe("消費税率の歴代がある区分は税率0%にできません。歴代を先にやめてください。");
    }));

  it("種まきの区分は税率0%の旗を変えない", () =>
    withRollback(async (db) => {
      const before = await getTaxCategory(NON_TAXABLE, TODAY, db);
      await updateTaxCategory(
        USER,
        { id: NON_TAXABLE, version: before!.version, name: "非課税", isZeroRate: false },
        db,
      );
      expect((await getTaxCategory(NON_TAXABLE, TODAY, db))?.isZeroRate).toBe(true);
    }));
});

describe("消費税率の世代", () => {
  it("詳細は新しい順で、状態と取り消せるかを持つ", () =>
    withRollback(async (db) => {
      const id = await withRate(db);
      const d = await getTaxCategory(id, TODAY, db);
      expect(d?.applied).toBe("8%（2019-10-01〜）");
      expect(d?.rates.map((r) => [r.label, r.effectiveFrom, r.status, r.canCancel])).toEqual([
        ["12.5%", "2100-01-01", "scheduled", true],
        ["8%", "2019-10-01", "current", false],
      ]);
      expect(d?.version).toBe(3);
    }));

  it("税率0%の区分には足せない", () =>
    withRollback(async (db) => {
      const d = await getTaxCategory(NON_TAXABLE, TODAY, db);
      const e = await fail(
        addTaxRate(
          USER,
          { taxCategoryId: NON_TAXABLE, categoryVersion: d!.version, ratePercent: "1", effectiveFrom: "2100-01-01" },
          db,
        ),
      );
      expect(e?.message).toBe("税率0%の区分には消費税率の歴代を付けられません。");
    }));

  it("古い区分の version では conflict", () =>
    withRollback(async (db) => {
      const id = await withRate(db);
      await expect(
        addTaxRate(USER, { taxCategoryId: id, categoryVersion: 1, ratePercent: "9", effectiveFrom: "2101-01-01" }, db),
      ).rejects.toThrow(CONFLICT_MESSAGE);
    }));

  it("同じ日の世代は足せず、直して同じ日にもできない", () =>
    withRollback(async (db) => {
      const id = await withRate(db);
      const e1 = await fail(
        addTaxRate(USER, { taxCategoryId: id, categoryVersion: 3, ratePercent: "9", effectiveFrom: "2019-10-01" }, db),
      );
      expect(e1?.fieldErrors).toEqual({ effectiveFrom: ["同じ税率区分で同じ適用開始日の消費税率が既にあります。"] });
      const future = (await getTaxCategory(id, TODAY, db))!.rates[0];
      const e2 = await fail(
        updateTaxRate(
          USER,
          { id: future.id, taxCategoryId: id, categoryVersion: 3, ratePercent: "9", effectiveFrom: "2019-10-01" },
          db,
        ),
      );
      expect(e2?.fieldErrors?.effectiveFrom).toHaveLength(1);
    }));

  it("初代は取り消せない", () =>
    withRollback(async (db) => {
      const id = await withRate(db);
      const first = (await getTaxCategory(id, TODAY, db))!.rates[1];
      const e = await fail(
        removeTaxRate(
          USER,
          { id: first.id, taxCategoryId: id, categoryVersion: 3, typedName: "テスト税A", typedPercent: "8" },
          db,
        ),
      );
      expect(e?.message).toBe("初代の消費税率は取り消しできません。");
    }));

  it("名前かパーセンテージが違えば取り消さず、合えば消して区分の version を上げる", () =>
    withRollback(async (db) => {
      const id = await withRate(db);
      const future = (await getTaxCategory(id, TODAY, db))!.rates[0];
      const base = { id: future.id, taxCategoryId: id, categoryVersion: 3 };
      for (const [typedName, typedPercent] of [
        ["テスト税B", "12.5"],
        ["テスト税A", "12"],
      ]) {
        const e = await fail(removeTaxRate(USER, { ...base, typedName, typedPercent }, db));
        expect(e?.message).toBe("税率区分名とパーセンテージが一致しません。");
      }
      await removeTaxRate(USER, { ...base, typedName: " テスト税A ", typedPercent: "+12.50%" }, db);
      const d = await getTaxCategory(id, TODAY, db);
      expect(d?.rates).toHaveLength(1);
      expect(d?.version).toBe(4);
    }));

  it("軽減税率の種まきは 8%", () =>
    withRollback(async (db) => expect((await getTaxCategory(REDUCED, TODAY, db))?.applied).toBe("8%（2019-10-01〜）")));
});
