// 責務: 棚卸の入力と確認の規則のテスト
import { describe, expect, it } from "vitest";

import { Decimal } from "@/core/decimal";

import {
  lastStocktakeText,
  pickBulkRows,
  RecordStocktakesInput,
  stocktakeConfirm,
  StocktakeRowInput,
  type BulkDraft,
} from "./stocktake";

const id = "12121212-1212-1212-1212-121212121202";
const row = { itemId: id, specId: id, partnerId: null, before: "10", after: "12.5", memo: "", aux: [] };
const msgs = (v: unknown) => {
  const r = StocktakeRowInput.safeParse(v);
  return r.success ? [] : r.error.issues.map((i) => `${i.path.join(".")}:${i.message}`);
};

describe("StocktakeRowInput", () => {
  it("数量を Decimal にし、付帯の空は棚卸前と同じ", () => {
    const r = StocktakeRowInput.parse({ ...row, aux: [{ typeId: id, before: "3", after: "" }] });
    expect(r.after.toString()).toBe("12.5");
    expect(r.before.toString()).toBe("10");
    expect(r.aux[0]!.after.toString()).toBe("3");
  });
  it("棚卸後が空・負なら after に文言", () => {
    expect(msgs({ ...row, after: "" })).toEqual(["after:棚卸後数量を入力してください。"]);
    expect(msgs({ ...row, after: "-1" })).toEqual(["after:棚卸後数量を入力してください。"]);
  });
  it("付帯の棚卸後が負なら誤り", () => {
    expect(msgs({ ...row, aux: [{ typeId: id, before: "3", after: "-1" }] })).toEqual([
      "aux.0.after:棚卸後数量を入力してください。",
    ]);
  });
  it("メモは trim、空は null、501 文字は誤り", () => {
    expect(StocktakeRowInput.parse({ ...row, memo: "  " }).memo).toBeNull();
    expect(StocktakeRowInput.parse({ ...row, memo: " 傷み " }).memo).toBe("傷み");
    expect(msgs({ ...row, memo: "あ".repeat(501) })).toHaveLength(1);
  });
  it("RecordStocktakesInput は 1 行以上", () => {
    expect(RecordStocktakesInput.safeParse({ rows: [] }).success).toBe(false);
  });
});

describe("pickBulkRows", () => {
  const d = (spec: string, after: string, auxAfter: string): BulkDraft => ({
    key: { specId: spec, partnerId: null },
    itemId: id,
    before: Decimal.parse("10"),
    after,
    aux: [{ typeId: id, before: Decimal.parse("1"), after: auxAfter }],
  });
  it("空の行は除き、付帯だけの行は誤り、棚卸前と同じ値も入る", () => {
    const r = pickBulkRows([d("spec-a", "4", ""), d("spec-c", "", ""), d("spec-b", "", "2")]);
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0]).toMatchObject({ specId: "spec-a", after: "4", memo: "" });
    expect(r.errors).toEqual({ "spec-b:-": "棚卸後数量を入力してください。" });
    expect(pickBulkRows([d("s", "10", "")]).rows).toHaveLength(1);
  });
});

describe("文言", () => {
  it("確認", () => {
    expect(stocktakeConfirm("10.0kg", "12.5kg")).toEqual({
      fact: "棚卸の結果を記録します。",
      detail: "棚卸前：10.0kg\n棚卸後：12.5kg",
      prompt: "この内容で記録しますか？",
    });
  });
  it("最終棚卸日", () => {
    expect(lastStocktakeText(null)).toBe("棚卸なし");
    expect(lastStocktakeText("2026-12-01")).toBe("最終棚卸 2026/12/01");
  });
});
