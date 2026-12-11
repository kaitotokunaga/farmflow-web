// 責務: 仕入の明細の確定の規則（理由の順・文言・変えられない値）の確認
import { describe, expect, it } from "vitest";

import {
  FIX_NOT_WEIGHT_MESSAGE,
  FIX_PAID_MESSAGE,
  FIX_REQUIRES_QUANTITY_MESSAGE,
  fixedChangeAction,
  fixedLineMessage,
  fixedLinesRefusal,
  fixRefusal,
  voidFixedRefusal,
} from "./line-fix";

describe("fixRefusal", () => {
  const ok = { weightSettlement: true, hasQuantity: true, paid: false };
  it("確定できるときは null", () => expect(fixRefusal(ok)).toBeNull());
  it("重量清算でない → 清算重量なし → 支払に入っている の順", () => {
    expect(fixRefusal({ weightSettlement: false, hasQuantity: false, paid: true })).toBe(FIX_NOT_WEIGHT_MESSAGE);
    expect(fixRefusal({ ...ok, hasQuantity: false, paid: true })).toBe(FIX_REQUIRES_QUANTITY_MESSAGE);
    expect(fixRefusal({ ...ok, paid: true })).toBe(FIX_PAID_MESSAGE);
  });
  it("文言", () => {
    expect(FIX_REQUIRES_QUANTITY_MESSAGE).toBe("清算重量を入れてから確定してください。");
    expect(FIX_NOT_WEIGHT_MESSAGE).toBe("重量清算の明細だけ確定できます。");
    expect(FIX_PAID_MESSAGE).toBe("支払に入っているため、確定・確定の取り消しはできません。");
  });
});

describe("fixedLineMessage", () => {
  it("明細の番号と操作を入れる", () =>
    expect(fixedLineMessage(2, "消せません")).toBe(
      "明細 No.2 は確定しているため、消せません。確定を取り消してから直してください。",
    ));
});

describe("fixedChangeAction", () => {
  const v = { grossQuantity: "500", quantity: "480", specId: "s", partnerId: "p" };
  it("同じなら null（単価・メモは見ない）", () => expect(fixedChangeAction(v, { ...v })).toBeNull());
  it("総重量 → 清算重量 → 規格 → 仕入先 の順", () => {
    const all = { grossQuantity: "1", quantity: "1", specId: "x", partnerId: "y" };
    expect(fixedChangeAction(v, all)).toBe("総重量を変えられません");
    expect(fixedChangeAction(v, { ...all, grossQuantity: "500" })).toBe("清算重量を変えられません");
    expect(fixedChangeAction(v, { ...v, specId: "x", partnerId: "y" })).toBe("規格を変えられません");
    expect(fixedChangeAction(v, { ...v, partnerId: "y" })).toBe("仕入先を変えられません");
  });
});

describe("fixedLinesRefusal", () => {
  const v = { grossQuantity: "500", quantity: "480", specId: "s", partnerId: "p" };
  const stored = [
    { ...v, id: "b", lineNo: 2, fixed: true },
    { ...v, id: "a", lineNo: 1, fixed: false },
  ];
  it("確定していない明細は消しても変えてもよい", () =>
    expect(fixedLinesRefusal(stored, [{ ...v, id: "b" }])).toBeNull());
  it("確定した明細を消すと「消せません」、値を変えるとその文言", () => {
    expect(fixedLinesRefusal(stored, [{ ...v, id: "a" }])).toBe(fixedLineMessage(2, "消せません"));
    expect(fixedLinesRefusal(stored, [{ ...v, id: "b", quantity: "1" }])).toBe(
      fixedLineMessage(2, "清算重量を変えられません"),
    );
  });
});

describe("voidFixedRefusal", () => {
  it("確定した明細があれば番号の若いものの文言、無ければ null", () => {
    expect(
      voidFixedRefusal([
        { lineNo: 3, fixed: true },
        { lineNo: 1, fixed: false },
        { lineNo: 2, fixed: true },
      ]),
    ).toBe(fixedLineMessage(2, "仕入を削除できません"));
    expect(voidFixedRefusal([{ lineNo: 1, fixed: false }])).toBeNull();
  });
});
