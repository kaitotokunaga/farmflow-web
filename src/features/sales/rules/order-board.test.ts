// 責務: 受注ボードの不足の表（規格ごとの受注残・今ある・不足、並び、数量未定の件数、表示の文字）の確認
import { describe, expect, it } from "vitest";

import { Decimal } from "@/core/decimal";

import { boardRowText, buildOrderBoard, type OrderDemand } from "./order-board";

const d = Decimal.parse;
const demand = (specId: string, quantity: string | null, o: Partial<OrderDemand> = {}): OrderDemand => ({
  specId,
  label: `品目${specId}`,
  unitName: "kg",
  tracksInventory: true,
  quantity: quantity === null ? null : d(quantity),
  ...o,
});
const stock = (entries: Record<string, string>) => new Map(Object.entries(entries).map(([k, v]) => [k, d(v)]));
const keys = (x: Decimal | null) => (x === null ? null : x.toKey());

describe("buildOrderBoard", () => {
  it("同じ規格の 300 と 500 は 800。在庫 500 なら不足 300", () => {
    const { rows, undecided } = buildOrderBoard([demand("A", "300"), demand("A", "500")], stock({ A: "500" }));
    expect(undecided).toBe(0);
    expect(rows).toHaveLength(1);
    expect([keys(rows[0].ordered), keys(rows[0].onHand), keys(rows[0].shortage)]).toEqual(["800", "500", "300"]);
  });
  it("在庫 450・受注 400 は不足なし（「—」）", () => {
    const [row] = buildOrderBoard([demand("A", "400")], stock({ A: "450" })).rows;
    expect(row.shortage).toBeNull();
    expect(boardRowText(row).shortage).toBe("—");
  });
  it("在庫の行が無ければ今あるは 0、不足は受注残", () => {
    const [row] = buildOrderBoard([demand("A", "10")], stock({})).rows;
    expect([keys(row.onHand), keys(row.shortage)]).toEqual(["0", "10"]);
  });
  it("在庫がマイナスならそのまま引く: −5・受注 10 → 不足 15", () => {
    const [row] = buildOrderBoard([demand("A", "10")], stock({ A: "-5" })).rows;
    expect(keys(row.shortage)).toBe("15");
  });
  it("在庫管理 OFF は今ある・不足とも null（文字は「—」）", () => {
    const [row] = buildOrderBoard([demand("A", "10", { tracksInventory: false })], stock({ A: "3" })).rows;
    expect([row.onHand, row.shortage]).toEqual([null, null]);
    expect(boardRowText(row)).toMatchObject({ onHand: "—", shortage: "—" });
  });
  it("数量 null だけの規格は行にせず、数量未定の件数に数える", () => {
    const r = buildOrderBoard([demand("A", null), demand("B", "1"), demand("B", null)], stock({ B: "5" }));
    expect(r.rows.map((x) => x.specId)).toEqual(["B"]);
    expect(r.undecided).toBe(2);
  });
  it("不足のある行が先。不足どうし・不足なしどうしは入力の順", () => {
    const r = buildOrderBoard(
      [demand("A", "1"), demand("B", "10"), demand("C", "1"), demand("D", "10")],
      stock({ A: "5", B: "5", C: "5", D: "5" }),
    );
    expect(r.rows.map((x) => x.specId)).toEqual(["B", "D", "A", "C"]);
  });
});

describe("表示の数（在庫の画面と同じ N1）と、見えている数で引く不足", () => {
  it("800 − 12.25 は 800.0 − 12.3 = 787.7（見えている数で足し引きが合う）", () => {
    const [row] = buildOrderBoard([demand("A", "800")], stock({ A: "12.25" })).rows;
    expect(keys(row.shortage)).toBe("787.7");
    expect(boardRowText(row)).toEqual({ ordered: "800.0kg", onHand: "12.3kg", shortage: "787.7kg" });
  });
  it("丸めると同じ数になる差（10.04 と 10）は不足にしない（「0.0kg ⚠」を出さない）", () => {
    const [row] = buildOrderBoard([demand("A", "10.04")], stock({ A: "10" })).rows;
    expect(row.shortage).toBeNull();
    expect(boardRowText(row)).toEqual({ ordered: "10.0kg", onHand: "10.0kg", shortage: "—" });
  });
  it("3 桁ごとの区切り", () => {
    const [row] = buildOrderBoard([demand("A", "1500")], stock({})).rows;
    expect(boardRowText(row)).toEqual({ ordered: "1,500.0kg", onHand: "0.0kg", shortage: "1,500.0kg" });
  });
});
