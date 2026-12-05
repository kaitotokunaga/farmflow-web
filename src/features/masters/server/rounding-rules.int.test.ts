// 責務: 端数処理の世代の読み書きを実 Postgres で確かめる（種まき: 支払＝切捨・請求＝切上）
import { expect, it } from "vitest";

import type { BusinessError } from "@/platform/errors";
import { withRollback } from "@/testing/with-rollback";

import { addRoundingRule, getRoundingTarget, listRoundingTargets, updateRoundingRule } from "./rounding-rules";

const USER = "44444444-4444-4444-8444-444444444444";
const TODAY = "2026-12-05";

it("支払と請求の 2 行と、適用中の文言", () =>
  withRollback(async (db) => {
    const list = await listRoundingTargets(TODAY, db);
    expect(list.map((r) => [r.target, r.label])).toEqual([
      ["payable", "支払"],
      ["receivable", "請求"],
    ]);
    expect(list[0].subtitle).toMatch(/^切捨（/);
    expect(list[1].subtitle).toMatch(/^切上（/);
  }));

it("世代を足すと予約、直すと方法が変わる", () =>
  withRollback(async (db) => {
    await addRoundingRule(USER, { target: "receivable", method: "floor", effectiveFrom: "2100-01-01" }, db);
    const d = await getRoundingTarget("receivable", TODAY, db);
    const added = d.rules[0];
    expect([added.label, added.effectiveFrom, added.status]).toEqual(["切捨", "2100-01-01", "scheduled"]);
    await updateRoundingRule(
      USER,
      { id: added.id, target: "receivable", method: "round_half_up", effectiveFrom: "2100-01-02" },
      db,
    );
    expect((await getRoundingTarget("receivable", TODAY, db)).rules[0]).toMatchObject({
      label: "四捨五入",
      effectiveFrom: "2100-01-02",
    });
  }));

it("同じ対象・同じ日は足せない", () =>
  withRollback(async (db) => {
    await addRoundingRule(USER, { target: "payable", method: "floor", effectiveFrom: "2100-01-01" }, db);
    const e = await addRoundingRule(
      USER,
      { target: "payable", method: "ceiling", effectiveFrom: "2100-01-01" },
      db,
    ).then(
      () => null,
      (x: unknown) => x as BusinessError,
    );
    expect(e?.fieldErrors).toEqual({ effectiveFrom: ["同じ対象・適用開始日の端数処理が既にあります。"] });
  }));
