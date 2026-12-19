import { describe, expect, it } from "vitest";

import { dropUnselectableOrder, orderOpenState, orderPrefill } from "./order-prefill";

const order = {
  id: "o1",
  partnerId: "c1",
  categoryId: "k1",
  specId: "s1",
  quantity: "12.5",
  memo: "朝どり",
  completedSalesDocumentId: null,
};
const data = {
  customers: [{ id: "c1" }],
  categories: [{ id: "k1", defaultTaxCategoryId: "t-reduced" }],
  specs: [{ id: "s1", categoryId: "k1" }],
  taxCategories: [{ id: "t-standard" }, { id: "t-reduced" }],
  prices: [
    { specId: "s1", effectiveFrom: "2026-01-01", purchaseUnitPrice: 80, salesUnitPrice: 120 },
    { specId: "s1", effectiveFrom: "2027-01-01", purchaseUnitPrice: 90, salesUnitPrice: 150 },
  ],
};
const TODAY = "2026-12-20";

describe("orderOpenState", () => {
  it("無い・済みは completed、区分が販売の新規で選べなければ suspended、ほかは open", () => {
    expect(orderOpenState(null, data)).toBe("completed");
    expect(orderOpenState({ ...order, completedSalesDocumentId: "d1" }, data)).toBe("completed");
    expect(orderOpenState({ ...order, categoryId: "k2" }, { ...data, specs: [] })).toBe("suspended");
    expect(orderOpenState(order, data)).toBe("open");
  });
});

describe("orderPrefill", () => {
  it("選べる受注は得意先・区分・規格・数量・メモが入り、単価は販売日の単価表、税は区分の既定", () => {
    expect(orderPrefill(order, data, TODAY)).toEqual({
      orderId: "o1",
      customerId: "c1",
      memo: "朝どり",
      line: { categoryId: "k1", specId: "s1", quantity: "12.5", unitPrice: "120", taxCategoryId: "t-reduced" },
      messages: [],
    });
  });

  it("得意先が停止なら得意先を空にして知らせる", () => {
    const r = orderPrefill(order, { ...data, customers: [] }, TODAY);
    expect(r.customerId).toBe("");
    expect(r.messages).toEqual(["停止された得意先です。選び直してください。"]);
  });

  it("規格が停止なら規格と単価を空にして知らせる（区分と既定の税は残す）", () => {
    const r = orderPrefill(order, { ...data, specs: [] }, TODAY);
    expect(r.line).toEqual({
      categoryId: "k1",
      specId: "",
      quantity: "12.5",
      unitPrice: "",
      taxCategoryId: "t-reduced",
    });
    expect(r.messages).toEqual(["停止された規格です。選び直してください。"]);
  });

  it("数量未定は数量が空", () => {
    expect(orderPrefill({ ...order, quantity: "" }, data, TODAY).line.quantity).toBe("");
  });

  it("単価表が無ければ単価は 0（画面で規格を選んだときと同じ）", () => {
    expect(orderPrefill(order, { ...data, prices: [] }, TODAY).line.unitPrice).toBe("0");
  });
});

describe("dropUnselectableOrder", () => {
  const options = {
    customers: [{ id: "c1" }],
    categories: [{ id: "k1" }],
    specs: [{ id: "s1", categoryId: "k1" }],
  };

  it("どれも選べればそのまま", () => {
    expect(dropUnselectableOrder(order, options)).toEqual({ values: order, messages: [] });
  });

  it("得意先・規格が停止なら空にして知らせる（ほかの値は残す）", () => {
    const r = dropUnselectableOrder(order, { ...options, customers: [], specs: [] });
    expect(r.values).toEqual({ ...order, partnerId: "", specId: "" });
    expect(r.messages).toEqual([
      "停止された得意先です。選び直してください。",
      "停止された規格です。選び直してください。",
    ]);
  });

  it("区分が停止なら区分と規格を空にして、区分だけ知らせる", () => {
    const r = dropUnselectableOrder(order, { ...options, categories: [], specs: [] });
    expect(r.values).toEqual({ ...order, categoryId: "", specId: "" });
    expect(r.messages).toEqual(["停止された区分です。選び直してください。"]);
  });
});

describe("品目が別の区分に移った受注（区分は規格の今の区分）", () => {
  // 受注は k1 のまま、規格 s1 の品目は k2 に移った
  const moved = {
    ...data,
    categories: [...data.categories, { id: "k2", defaultTaxCategoryId: "t-standard" }],
    specs: [{ id: "s1", categoryId: "k2" }],
  };

  it("開けるかは今の区分で決める（元の区分が停止でも、今の区分が選べれば開く）", () => {
    expect(orderOpenState(order, { ...moved, categories: [{ id: "k2" }] })).toBe("open");
    // 今の区分が選べなければ、規格も選べない（停止した区分の規格は出ない）ので元の区分で見る
    expect(orderOpenState({ ...order, categoryId: "k9" }, { ...data, specs: [] })).toBe("suspended");
  });

  it("販売の初期値は今の区分と、その区分の既定の税", () => {
    const r = orderPrefill(order, moved, TODAY);
    expect(r.line.categoryId).toBe("k2");
    expect(r.line.specId).toBe("s1");
    expect(r.line.taxCategoryId).toBe("t-standard");
    expect(r.messages).toEqual([]);
  });

  it("直しの初期値も今の区分（規格は残る）", () => {
    const r = dropUnselectableOrder(order, {
      customers: [{ id: "c1" }],
      categories: [{ id: "k1" }, { id: "k2" }],
      specs: [{ id: "s1", categoryId: "k2" }],
    });
    expect(r.values).toEqual({ ...order, categoryId: "k2" });
    expect(r.messages).toEqual([]);
  });
});
