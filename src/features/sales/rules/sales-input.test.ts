// 責務: 販売の入力検証の確認。文言は WinUI 版と同じ
import { describe, expect, it } from "vitest";
import {
  ALLOCATION_DUPLICATE_MESSAGE,
  ALLOCATION_NEGATIVE_LINE_MESSAGE,
  ALLOCATION_QUANTITY_MESSAGE,
  ALLOCATION_REQUIRED_MESSAGE,
  CUSTOMER_REQUIRED,
  SALES_DATE_REQUIRED,
  SALES_QUANTITY_MESSAGE,
  SURCHARGE_PRICE_MESSAGE,
  SOURCE_PARTNER_REQUIRED,
  SaveSalesInput,
  allocationTotalMessage,
  salesLineIssues,
  type SalesLineCategory,
} from "./sales-input";

const ID = "11111111-1111-1111-1111-111111111111";
const ID2 = "22222222-2222-2222-2222-222222222222";
const line = (over: Record<string, unknown> = {}) => ({
  id: null,
  categoryId: ID,
  specId: ID,
  quantity: "1",
  unitPrice: "100",
  unitPriceTaxMode: "exclusive",
  taxCategoryId: ID,
  surchargeTypeId: null,
  surchargeUnitPrice: "",
  sourcePartnerId: null,
  memo: "",
  internalMemo: "",
  auxiliaries: [],
  allocate: false,
  allocations: [],
  ...over,
});
const input = (over: Record<string, unknown> = {}, lines = [line()]) => ({
  id: null,
  version: null,
  salesDate: "2026-08-01",
  customerId: ID,
  memo: "",
  internalMemo: "",
  renumberConfirmed: false,
  shortageConfirmed: false,
  orderIds: [],
  lines,
  ...over,
});
const messages = (r: ReturnType<typeof SaveSalesInput.safeParse>) =>
  r.success ? [] : r.error.issues.map((i) => i.message);

describe("SaveSalesInput", () => {
  it("正しい入力は通る", () => expect(SaveSalesInput.safeParse(input()).success).toBe(true));
  it("販売日・得意先・規格の欠け", () => {
    expect(messages(SaveSalesInput.safeParse(input({ salesDate: "" })))).toContain(SALES_DATE_REQUIRED);
    expect(messages(SaveSalesInput.safeParse(input({ customerId: "" })))).toContain(CUSTOMER_REQUIRED);
    expect(messages(SaveSalesInput.safeParse(input({}, [line({ specId: "" })])))).toHaveLength(1);
  });
  it("数量 0 と空は止める", () => {
    expect(messages(SaveSalesInput.safeParse(input({}, [line({ quantity: "0" })])))).toEqual([SALES_QUANTITY_MESSAGE]);
    expect(messages(SaveSalesInput.safeParse(input({}, [line({ quantity: "" })])))).toEqual([SALES_QUANTITY_MESSAGE]);
  });
  it("負の数量は通る", () =>
    expect(SaveSalesInput.safeParse(input({}, [line({ quantity: "-5" })])).success).toBe(true));
  it("受注は 50 件まで・重複なし。省けば空", () => {
    const ids = (n: number) =>
      Array.from({ length: n }, (_, i) => `00000000-0000-0000-0000-${String(i).padStart(12, "0")}`);
    expect(SaveSalesInput.safeParse(input({ orderIds: ids(50) })).success).toBe(true);
    expect(SaveSalesInput.safeParse(input({ orderIds: ids(51) })).success).toBe(false);
    expect(SaveSalesInput.safeParse(input({ orderIds: [ID, ID] })).success).toBe(false);
    expect(SaveSalesInput.parse(input({ orderIds: undefined })).orderIds).toEqual([]);
  });
  it("受注の id は小文字にそろえ、大文字・小文字だけが違う同じ id は重複として拒む", () => {
    const upper = "ABCDEF01-2345-6789-ABCD-EF0123456789";
    expect(SaveSalesInput.parse(input({ orderIds: [upper] })).orderIds).toEqual([upper.toLowerCase()]);
    expect(SaveSalesInput.safeParse(input({ orderIds: [upper, upper.toLowerCase()] })).success).toBe(false);
  });
});

const standard: SalesLineCategory = { pricingMode: "standard", splitInventoryBySupplier: false, tracksInventory: true };
const split: SalesLineCategory = { ...standard, splitInventoryBySupplier: true };
const weight: SalesLineCategory = {
  pricingMode: "weight_settlement",
  splitInventoryBySupplier: false,
  tracksInventory: true,
};
const issuesOf = (category: SalesLineCategory, over: Record<string, unknown>) => {
  const r = SaveSalesInput.safeParse(input({}, [line(over)]));
  if (!r.success && r.error.issues.some((i) => i.message !== SALES_QUANTITY_MESSAGE)) throw new Error("schema");
  return salesLineIssues(category, SaveSalesInput.parse(input({}, [line({ quantity: "1", ...over })])).lines[0]).map(
    (i) => i.message,
  );
};
const alloc = (purchaseLineId: string, quantity: string) => ({ purchaseLineId, quantity });

describe("加算単価", () => {
  const surcharge = (v: string) => SaveSalesInput.safeParse(input({}, [line({ surchargeUnitPrice: v })]));
  it("空と整数（負も可）は通る", () => {
    for (const v of ["", "0", "10", "-1", "-1000000000"]) expect(surcharge(v).success).toBe(true);
  });
  it("小数・下限未満・int4 超えは止める", () => {
    for (const v of ["1.5", "-1000000001", "2147483648"])
      expect(messages(surcharge(v))).toEqual([SURCHARGE_PRICE_MESSAGE]);
  });
});

describe("salesLineIssues", () => {
  it("生産者分割 ON・紐づけないで仕入先なしは止める", () => {
    expect(issuesOf(split, {})).toEqual([SOURCE_PARTNER_REQUIRED]);
    expect(issuesOf(split, { sourcePartnerId: ID })).toEqual([]);
  });
  it("重量清算で紐づけるのに 0 件は止める", () => {
    expect(issuesOf(weight, { quantity: "500", allocate: true })).toEqual([ALLOCATION_REQUIRED_MESSAGE]);
  });
  it("合計が重量と同じなら通る（300.5 + 199.5 = 500）", () => {
    expect(
      issuesOf(weight, { quantity: "500", allocate: true, allocations: [alloc(ID, "300.5"), alloc(ID2, "199.5")] }),
    ).toEqual([]);
  });
  it("合計が違えば止める", () => {
    expect(
      issuesOf(weight, { quantity: "500", allocate: true, allocations: [alloc(ID, "300"), alloc(ID2, "150")] }),
    ).toEqual([allocationTotalMessage("450", "500", "kg")]);
  });
  it("同じ仕入の明細は 1 回だけ", () => {
    expect(
      issuesOf(weight, { quantity: "500", allocate: true, allocations: [alloc(ID, "250"), alloc(ID, "250")] }),
    ).toEqual([ALLOCATION_DUPLICATE_MESSAGE]);
  });
  it("紐づける重量は 0 より大きい", () => {
    for (const q of ["0", "-1"])
      expect(
        issuesOf(weight, { quantity: "500", allocate: true, allocations: [alloc(ID, q), alloc(ID2, "500")] }),
      ).toContain(ALLOCATION_QUANTITY_MESSAGE);
  });
  it("重量が負の明細は紐づけられない", () => {
    expect(issuesOf(weight, { quantity: "-5", allocate: true, allocations: [alloc(ID, "5")] })).toEqual([
      ALLOCATION_NEGATIVE_LINE_MESSAGE,
    ]);
  });
  it("標準の区分では allocate を無視する", () => {
    expect(issuesOf(standard, { allocate: true })).toEqual([]);
    expect(issuesOf(split, { allocate: true })).toEqual([SOURCE_PARTNER_REQUIRED]);
  });
});
