// 責務: 仕入の入力検証の確認。文言は WinUI 版と同じ
import { describe, expect, it } from "vitest";

import { Decimal } from "@/core/decimal";

import {
  DecimalText,
  DeletePurchaseInput,
  GROSS_QUANTITY_MESSAGE,
  INBOUND_QUANTITY_MESSAGE,
  LINES_REQUIRED,
  PARTNER_REQUIRED,
  PURCHASE_DATE_REQUIRED,
  QUANTITY_MESSAGE,
  SavePurchaseInput,
  lineQuantityError,
} from "./purchase-input";

const ID = "11111111-1111-1111-1111-111111111111";
const line = (over: Record<string, unknown> = {}) => ({
  id: null,
  specId: ID,
  pricingMode: "standard",
  requiresStrictInboundQuantity: false,
  quantity: "1",
  grossQuantity: "",
  inboundQuantity: "",
  unitPrice: "100",
  unitPriceTaxMode: "exclusive",
  taxCategoryId: ID,
  memo: "",
  internalMemo: "",
  auxiliaries: [],
  ...over,
});
const save = (over: Record<string, unknown> = {}) => ({
  id: null,
  version: null,
  categoryId: ID,
  purchaseDate: "2026-12-06",
  deliveryDate: null,
  partnerId: ID,
  memo: "",
  internalMemo: "",
  lines: [line()],
  renumberConfirmed: false,
  ...over,
});
const messages = (input: unknown) => {
  const r = SavePurchaseInput.safeParse(input);
  return r.success ? [] : r.error.issues.map((i) => i.message);
};
const weight = (over: Record<string, unknown> = {}) =>
  line({ pricingMode: "weight_settlement", quantity: "", grossQuantity: "10", ...over });

describe("DecimalText", () => {
  it("空・空白は null、数値は Decimal、負数・小数も通る", () => {
    expect(DecimalText.parse("")).toBeNull();
    expect(DecimalText.parse("  ")).toBeNull();
    expect(DecimalText.parse("1.5")!.eq(Decimal.parse("1.5"))).toBe(true);
    expect(DecimalText.parse("-2")!.eq(Decimal.parse("-2"))).toBe(true);
  });
  it("数値でなければ拒む", () => {
    expect(DecimalText.safeParse("abc").error?.issues[0].message).toBe("数値で入力してください。");
  });
  it("整数 14 桁・小数 4 桁まで（末尾の 0 は数えない）。越えれば拒む", () => {
    const digits = "整数は14桁、小数は4桁までで入力してください。";
    expect(DecimalText.parse("1.0001")!.eq(Decimal.parse("1.0001"))).toBe(true);
    expect(DecimalText.parse("1.50000")!.eq(Decimal.parse("1.5"))).toBe(true);
    expect(DecimalText.parse("-99999999999999.9999")!.toString()).toBe("-99999999999999.9999");
    expect(DecimalText.safeParse("1.00005").error?.issues[0].message).toBe(digits);
    expect(DecimalText.safeParse("100000000000000").error?.issues[0].message).toBe(digits);
    expect(DecimalText.safeParse("-100000000000000").error?.issues[0].message).toBe(digits);
  });
});

describe("SavePurchaseInput", () => {
  it("正しい入力は通り、付帯の空は 0 になる", () => {
    const r = SavePurchaseInput.parse(save({ lines: [line({ auxiliaries: [{ typeId: ID, quantity: "" }] })] }));
    expect(r.lines[0].auxiliaries[0].quantity.isZero()).toBe(true);
  });
  it("仕入日・仕入先・明細の必須", () => {
    expect(messages(save({ purchaseDate: "" }))).toEqual([PURCHASE_DATE_REQUIRED]);
    expect(messages(save({ partnerId: "" }))).toEqual([PARTNER_REQUIRED]);
    expect(messages(save({ lines: [] }))).toEqual([LINES_REQUIRED]);
    expect(messages(save({ lines: [line({ specId: "" })] }))).toEqual([LINES_REQUIRED]);
  });
  it("単価は必須", () => {
    expect(messages(save({ lines: [line({ unitPrice: "" })] }))).toEqual(["数値で入力してください。"]);
    expect(SavePurchaseInput.safeParse(save({ lines: [line({ unitPrice: "0" })] })).success).toBe(true);
  });
  it("標準は数量が空・0 で拒む", () => {
    expect(messages(save({ lines: [line({ quantity: "" })] }))).toEqual([QUANTITY_MESSAGE]);
    expect(messages(save({ lines: [line({ quantity: "0" })] }))).toEqual([QUANTITY_MESSAGE]);
    expect(SavePurchaseInput.safeParse(save({ lines: [line({ quantity: "-2" })] })).success).toBe(true);
  });
  it("重量清算は総重量が空・0 で拒み、清算重量が空は通る", () => {
    expect(messages(save({ lines: [weight({ grossQuantity: "" })] }))).toEqual([GROSS_QUANTITY_MESSAGE]);
    expect(messages(save({ lines: [weight({ grossQuantity: "0" })] }))).toEqual([GROSS_QUANTITY_MESSAGE]);
    expect(SavePurchaseInput.safeParse(save({ lines: [weight()] })).success).toBe(true);
  });
  it("重量清算の清算重量 0 は空と同じ未確定で通る（WinUI は 0 を未確定とみなす）", () => {
    expect(SavePurchaseInput.safeParse(save({ lines: [weight({ quantity: "0" })] })).success).toBe(true);
  });
  it("厳密な入庫重量は空・0 で拒む", () => {
    const strict = { requiresStrictInboundQuantity: true };
    expect(messages(save({ lines: [weight(strict)] }))).toEqual([INBOUND_QUANTITY_MESSAGE]);
    expect(SavePurchaseInput.safeParse(save({ lines: [weight({ ...strict, inboundQuantity: "9" })] })).success).toBe(
      true,
    );
  });
  it("数量の誤りは明細のその欄の path に付く", () => {
    const r = SavePurchaseInput.safeParse(save({ lines: [line({ quantity: "" })] }));
    expect(r.error?.issues[0].path).toEqual(["lines", 0, "quantity"]);
  });
});

describe("lineQuantityError", () => {
  const d = (s: string) => Decimal.parse(s);
  it("区分の値で同じ検査をやり直せる", () => {
    const q = { quantity: null, grossQuantity: d("5"), inboundQuantity: null };
    expect(lineQuantityError({ pricingMode: "weight_settlement", requiresStrictInboundQuantity: false }, q)).toBeNull();
    expect(lineQuantityError({ pricingMode: "weight_settlement", requiresStrictInboundQuantity: true }, q)).toBe(
      INBOUND_QUANTITY_MESSAGE,
    );
    expect(lineQuantityError({ pricingMode: "standard", requiresStrictInboundQuantity: false }, q)).toBe(
      QUANTITY_MESSAGE,
    );
  });
});

describe("DeletePurchaseInput", () => {
  it("id と版が要る", () => {
    expect(DeletePurchaseInput.safeParse({ id: ID, version: 1 }).success).toBe(true);
    expect(DeletePurchaseInput.safeParse({ id: ID, version: 0 }).success).toBe(false);
  });
});
