// 責務: 棚卸の入力と確認の規則のテスト
import { describe, expect, it } from "vitest";

import { Decimal } from "@/core/decimal";
import { DECIMAL_DIGITS_MESSAGE } from "@/core/decimal-text";

import {
  goneRowsMessage,
  hiddenRowsMessage,
  lastStocktakeText,
  pickBulkRows,
  RecordStocktakesInput,
  stocktakeConfirm,
  StocktakeRowInput,
  UpdateStocktakeInput,
  type BulkDraft,
} from "./stocktake";

const id = "12121212-1212-1212-1212-121212121202";
const row = { itemId: id, specId: id, partnerId: null, before: "10", after: "12.5", memo: "", aux: [] };
const msgs = (v: unknown) => {
  const r = StocktakeRowInput.safeParse(v);
  return r.success ? [] : r.error.issues.map((i) => `${i.path.join(".")}:${i.message}`);
};

describe("StocktakeRowInput", () => {
  it("数量を Decimal にし、付帯の空は 0（WinUI StocktakeDialog.ReadAuxiliaries の BlankAsZero）", () => {
    const r = StocktakeRowInput.parse({ ...row, aux: [{ typeId: id, before: "3", after: " " }] });
    expect(r.after.toString()).toBe("12.5");
    expect(r.before.toString()).toBe("10");
    expect(r.aux[0]!.after.toString()).toBe("0");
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
  it("RecordStocktakesInput は 1 行以上 1000 行まで", () => {
    expect(RecordStocktakesInput.safeParse({ rows: [] }).success).toBe(false);
    expect(RecordStocktakesInput.safeParse({ rows: Array(1000).fill(row) }).success).toBe(true);
    expect(RecordStocktakesInput.safeParse({ rows: Array(1001).fill(row) }).success).toBe(false);
  });
  it("小数 5 桁以上は after・付帯の after に桁の文言（列は numeric(18,4)）。4 桁は通る", () => {
    expect(msgs({ ...row, after: "0.00005" })).toEqual([`after:${DECIMAL_DIGITS_MESSAGE}`]);
    expect(msgs({ ...row, after: "0.0005" })).toEqual([]);
    expect(msgs({ ...row, aux: [{ typeId: id, before: "3", after: "1.00001" }] })).toEqual([
      `aux.0.after:${DECIMAL_DIGITS_MESSAGE}`,
    ]);
  });
  it("同じ付帯の種類が 2 つあれば誤り", () => {
    const aux = { typeId: id, before: "3", after: "" };
    expect(msgs({ ...row, aux: [aux, aux] })).toEqual(["aux:同じ付帯が 2 つあります。開き直してください"]);
  });
});

describe("UpdateStocktakeInput", () => {
  const upd = { id, version: 1, after: "8", aux: [] };
  const umsgs = (v: unknown) => {
    const r = UpdateStocktakeInput.safeParse(v);
    return r.success ? [] : r.error.issues.map((i) => `${i.path.join(".")}:${i.message}`);
  };
  it("メモは持たない（WinUI の修正のダイアログにメモの欄は無い）", () => {
    expect(UpdateStocktakeInput.parse({ ...upd, memo: "x" })).not.toHaveProperty("memo");
  });
  it("小数 5 桁以上・同じ付帯 2 つは誤り", () => {
    expect(umsgs({ ...upd, after: "0.00005" })).toEqual([`after:${DECIMAL_DIGITS_MESSAGE}`]);
    const aux = { typeId: id, before: "3", after: "4" };
    expect(umsgs({ ...upd, aux: [aux, aux] })).toEqual(["aux:同じ付帯が 2 つあります。開き直してください"]);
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
  it("付帯の空は棚卸前の値を明示して入れる（まとめて棚卸は空なら前と同じ。設計 §5.4）", () => {
    expect(pickBulkRows([d("s", "4", " ")]).rows[0].aux).toEqual([{ typeId: id, before: "1", after: "1" }]);
    expect(pickBulkRows([d("t", "4", "3")]).rows[0].aux[0].after).toBe("3");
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
  it("在庫の行が無くなった入力", () => {
    expect(goneRowsMessage(["白菜 規格1"])).toBe("白菜 規格1 は在庫の行が無くなったため、入力を外しました。");
    expect(goneRowsMessage(["白菜 規格1", "大根 L"])).toBe(
      "白菜 規格1、大根 L は在庫の行が無くなったため、入力を外しました。",
    );
  });
  it("隠れた行の誤り", () => {
    expect(hiddenRowsMessage(["白菜 規格1", "大根 L"])).toBe(
      "絞り込みで隠れている行に誤りがあります：白菜 規格1、大根 L",
    );
  });
});
