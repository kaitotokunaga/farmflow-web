// 責務: 収穫の入力検証の確認
import { describe, expect, it } from "vitest";
import { HARVEST_DATE_REQUIRED, SaveHarvestInput } from "./harvest-input";
import { LINES_REQUIRED, QUANTITY_MESSAGE } from "./purchase-input";

const ID = "11111111-1111-1111-1111-111111111111";
const line = (over: Record<string, unknown> = {}) => ({
  id: null,
  specId: ID,
  quantity: "10",
  unitPrice: "0",
  unitPriceTaxMode: "exclusive",
  memo: null,
  auxiliaries: [],
  ...over,
});
const save = (over: Record<string, unknown> = {}) => ({
  id: null,
  version: null,
  purchaseDate: "2026-12-07",
  deliveryDate: null,
  memo: null,
  lines: [line()],
  ...over,
});
const messages = (v: unknown) => {
  const r = SaveHarvestInput.safeParse(v);
  return r.success ? [] : r.error.issues.map((i) => i.message);
};

describe("SaveHarvestInput", () => {
  it("正しい入力は通る（単価 0・負の数量も可）", () => {
    expect(SaveHarvestInput.safeParse(save()).success).toBe(true);
    expect(SaveHarvestInput.safeParse(save({ lines: [line({ quantity: "-5" })] })).success).toBe(true);
  });
  it("収穫日なし", () => expect(messages(save({ purchaseDate: "" }))).toContain(HARVEST_DATE_REQUIRED));
  it("明細 0 件", () => expect(messages(save({ lines: [] }))).toContain(LINES_REQUIRED));
  it("数量 0・空", () => {
    expect(messages(save({ lines: [line({ quantity: "0" })] }))).toContain(QUANTITY_MESSAGE);
    expect(messages(save({ lines: [line({ quantity: "" })] }))).toContain(QUANTITY_MESSAGE);
  });
});
