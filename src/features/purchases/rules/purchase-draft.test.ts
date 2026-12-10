// 責務: 仕入の下書きの規則（入力の検証・仕入として保存できるか・クイックの値から明細へ・最近使った順）の確認
import { describe, expect, it } from "vitest";

import {
  CATEGORY_REQUIRED,
  SavePurchaseDraftInput,
  canSaveAsPurchase,
  draftOpenState,
  dropUnselectable,
  orderByRecent,
  quickToPurchaseLine,
  type QuickValues,
} from "./purchase-draft";
import { DECIMAL_DIGITS_MESSAGE } from "@/core/decimal-text";

const ID = "11111111-1111-1111-1111-111111111111";
const draft = (over: Record<string, unknown> = {}) => ({
  id: null,
  categoryId: ID,
  purchaseDate: null,
  partnerId: null,
  itemId: null,
  specId: null,
  grossQuantity: "",
  quantity: "",
  unitPrice: "",
  memo: null,
  auxiliaries: [],
  ...over,
});
const quick = (over: Partial<QuickValues> = {}): QuickValues => ({
  categoryId: ID,
  purchaseDate: "2026-12-07",
  partnerId: ID,
  specId: ID,
  grossQuantity: "",
  quantity: "10",
  unitPrice: "",
  memo: "",
  auxiliaries: {},
  ...over,
});
const standard = { pricingMode: "standard" } as const;
const weight = { pricingMode: "weight_settlement" } as const;
const messages = (r: { success: boolean; error?: { issues: { message: string }[] } }) =>
  r.error?.issues.map((i) => i.message) ?? [];

describe("SavePurchaseDraftInput", () => {
  it("区分だけで通り、空の数量・単価は null", () => {
    const r = SavePurchaseDraftInput.parse(draft());
    expect(r.quantity).toBeNull();
    expect(r.grossQuantity).toBeNull();
    expect(r.unitPrice).toBeNull();
  });

  it("区分なしは「区分を選んでください。」", () => {
    expect(CATEGORY_REQUIRED).toBe("区分を選んでください。");
    expect(messages(SavePurchaseDraftInput.safeParse(draft({ categoryId: "" })))).toEqual([CATEGORY_REQUIRED]);
    expect(messages(SavePurchaseDraftInput.safeParse(draft({ categoryId: null })))).toEqual([CATEGORY_REQUIRED]);
  });

  it("桁あふれの数量は伝票 1 の桁の誤り", () => {
    expect(messages(SavePurchaseDraftInput.safeParse(draft({ quantity: "1".repeat(15) })))).toEqual([
      DECIMAL_DIGITS_MESSAGE,
    ]);
  });

  it("補助数量は種類と数量", () => {
    const r = SavePurchaseDraftInput.parse(draft({ auxiliaries: [{ typeId: ID, quantity: "3" }] }));
    expect(r.auxiliaries[0].quantity?.toString()).toBe("3");
  });
});

describe("canSaveAsPurchase", () => {
  it("標準は仕入日・仕入先・規格・数量がそろえば true", () => {
    expect(canSaveAsPurchase(quick(), standard)).toBe(true);
  });

  it("規格なし・仕入日なし・仕入先なし・区分なしは false", () => {
    expect(canSaveAsPurchase(quick({ specId: null }), standard)).toBe(false);
    expect(canSaveAsPurchase(quick({ purchaseDate: null }), standard)).toBe(false);
    expect(canSaveAsPurchase(quick({ partnerId: null }), standard)).toBe(false);
    expect(canSaveAsPurchase(quick(), null)).toBe(false);
  });

  it("数量 0・空・壊れた数値は false", () => {
    expect(canSaveAsPurchase(quick({ quantity: "0" }), standard)).toBe(false);
    expect(canSaveAsPurchase(quick({ quantity: "" }), standard)).toBe(false);
    expect(canSaveAsPurchase(quick({ quantity: "1".repeat(15) }), standard)).toBe(false);
  });

  it("単価が壊れていれば false（空は 0 で通る）", () => {
    expect(canSaveAsPurchase(quick({ unitPrice: "abc" }), standard)).toBe(false);
  });

  it("重量清算は総重量があれば true（数量は要らない）", () => {
    expect(canSaveAsPurchase(quick({ quantity: "", grossQuantity: "50" }), weight)).toBe(true);
    expect(canSaveAsPurchase(quick({ quantity: "10", grossQuantity: "" }), weight)).toBe(false);
  });
});

describe("quickToPurchaseLine", () => {
  it("標準は入庫と数量が同じ、単価の空は 0", () => {
    expect(quickToPurchaseLine(quick(), standard)).toEqual({
      grossQuantity: null,
      inboundQuantity: "10",
      quantity: "10",
      unitPrice: "0",
    });
  });

  it("重量清算は総重量 = 入庫重量、清算重量は未確定", () => {
    expect(quickToPurchaseLine(quick({ quantity: "", grossQuantity: "50", unitPrice: "120" }), weight)).toEqual({
      grossQuantity: "50",
      inboundQuantity: "50",
      quantity: null,
      unitPrice: "120",
    });
  });
});

describe("orderByRecent", () => {
  it("最近使った順を先に、残りは元の順", () => {
    const r = orderByRecent([{ id: "a" }, { id: "b" }, { id: "c" }], ["c", "x", "a"]);
    expect(r.map((x) => x.id)).toEqual(["c", "a", "b"]);
  });
});

describe("dropUnselectable", () => {
  const P = "22222222-2222-2222-2222-222222222222";
  const S = "33333333-3333-3333-3333-333333333333";
  const I = "44444444-4444-4444-4444-444444444444";
  const A = "55555555-5555-5555-5555-555555555555";
  const form = {
    partners: [{ id: P }],
    specs: [{ id: S, itemId: I, specName: "規格1" }],
    auxiliaryTypes: [{ id: A }],
  };
  const v = { partnerId: P, itemId: I, specId: S, auxiliaries: { [A]: "1" } };

  it("今選べる値はそのまま、文言なし", () => {
    expect(dropUnselectable(v, form)).toEqual({ ...v, messages: [] });
  });
  it("停止された仕入先は空にして選び直しを促す", () => {
    expect(dropUnselectable({ ...v, partnerId: ID }, form)).toEqual({
      ...v,
      partnerId: null,
      messages: ["停止された仕入先です。選び直してください。"],
    });
  });
  it("停止された規格は品目を残して規格未定に", () => {
    expect(dropUnselectable({ ...v, specId: ID }, form)).toEqual({
      ...v,
      specId: null,
      messages: ["停止された規格です。選び直してください。"],
    });
  });
  it("品目ごと選べなければ品目も空に", () => {
    const r = dropUnselectable({ ...v, itemId: ID, specId: ID }, form);
    expect(r).toMatchObject({ itemId: null, specId: null, messages: ["停止された品目です。選び直してください。"] });
    expect(dropUnselectable({ ...v, itemId: ID, specId: null }, form)).toMatchObject({ itemId: null });
  });
  it("品目だけの下書きは、規格を持つ品目が選べるならそのまま", () => {
    expect(dropUnselectable({ ...v, specId: null }, form).messages).toEqual([]);
  });
  it("停止された付帯の種類の数量は落とす", () => {
    expect(dropUnselectable({ ...v, auxiliaries: { [A]: "1", [ID]: "2" } }, form)).toEqual({
      ...v,
      messages: ["停止された付帯数量の種類があります。入れ直してください。"],
    });
  });
});

describe("draftOpenState", () => {
  const listed = [{ id: ID }];
  it("無い下書き・仕上げ済みは completed、区分が入口に無ければ suspended、ほかは open", () => {
    expect(draftOpenState(null, listed)).toBe("completed");
    expect(draftOpenState({ categoryId: ID, completed: true }, listed)).toBe("completed");
    expect(draftOpenState({ categoryId: "99999999-9999-9999-9999-999999999999", completed: false }, listed)).toBe(
      "suspended",
    );
    expect(draftOpenState({ categoryId: ID, completed: false }, listed)).toBe("open");
  });
});
