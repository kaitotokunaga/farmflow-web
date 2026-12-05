// 責務: 端数処理の世代の入力の単体テスト
import { expect, it } from "vitest";

import { RoundingRuleInput } from "./rounding-input";

it("対象・方法・日付を受ける", () =>
  expect(RoundingRuleInput.parse({ target: "receivable", method: "ceiling", effectiveFrom: "2100-01-01" })).toEqual({
    target: "receivable",
    method: "ceiling",
    effectiveFrom: "2100-01-01",
  }));

it("知らない方法は拒む", () =>
  expect(
    RoundingRuleInput.safeParse({ target: "payable", method: "bankers", effectiveFrom: "2100-01-01" }).success,
  ).toBe(false));
