// 責務: 仕入の入力（保存・削除）の検証。画面とサーバーで同じものを使う。数量は十進数の文字列で受け、空は null
import { z } from "zod";

import { Decimal } from "@/core/decimal";
import { tryParseDecimalInput } from "@/core/decimal-input-parsing";
import { Id, requiredId } from "@/core/id";

import type { LineCategory } from "./purchase-amounts";

// masters の入口は server-only を含み client から import できない。旧データの固定 ID は RFC に合わないので guid
export const Version = z.number().int().min(1);

export const DECIMAL_MESSAGE = "数値で入力してください。";
export const DECIMAL_DIGITS_MESSAGE = "整数は14桁、小数は4桁までで入力してください。";
export const PURCHASE_DATE_REQUIRED = "仕入日は必須です。";
export const PARTNER_REQUIRED = "仕入先は必須です。";
export const LINES_REQUIRED = "明細に区分・品目を入力してください。";
export const GROSS_QUANTITY_MESSAGE = "重量清算の明細には総重量（0以外）を入力してください。";
export const INBOUND_QUANTITY_MESSAGE = "重量清算の明細には入庫重量（0以外）を入力してください。";
export const QUANTITY_MESSAGE = "明細に数量（0以外）を入力してください。";
/** 読むだけの仕入の文言（画面に出し、サーバーは保存・削除を拒む） */
export const VOIDED_MESSAGE = "この仕入は削除されています。";
export const settledMessage = (unitNumber: string) =>
  `支払 ${unitNumber} に入っているため、支払の画面ができるまで直せません。`;

// DB の numeric(18,4) に丸めずに入る桁。末尾の 0 は数えない
const fitsColumn = (d: Decimal): boolean => {
  const [int, frac = ""] = d.abs().toKey().split(".");
  return int.length <= 14 && frac.length <= 4;
};

/** 空・空白は null、十進数は Decimal、それ以外と桁あふれは誤り */
export const DecimalText = z.string().transform((text, ctx): Decimal | null => {
  if (text.trim() === "") return null;
  const d = tryParseDecimalInput(text);
  if (d === null) ctx.addIssue({ code: "custom", message: DECIMAL_MESSAGE });
  else if (!fitsColumn(d)) ctx.addIssue({ code: "custom", message: DECIMAL_DIGITS_MESSAGE });
  return d;
});

type Quantities = { quantity: Decimal | null; grossQuantity: Decimal | null; inboundQuantity: Decimal | null };
export type QuantityField = "quantity" | "grossQuantity" | "inboundQuantity";

const missing = (d: Decimal | null) => d === null || d.isZero();

/** 数量の誤り（無ければ null）と、誤りを付ける欄。サーバーは DB から引いた区分で同じ検査を繰り返す */
export function lineQuantityIssue(
  category: LineCategory,
  q: Quantities,
): { field: QuantityField; message: string } | null {
  if (category.pricingMode === "standard")
    return missing(q.quantity) ? { field: "quantity", message: QUANTITY_MESSAGE } : null;
  if (missing(q.grossQuantity)) return { field: "grossQuantity", message: GROSS_QUANTITY_MESSAGE };
  if (category.requiresStrictInboundQuantity && missing(q.inboundQuantity))
    return { field: "inboundQuantity", message: INBOUND_QUANTITY_MESSAGE };
  // 清算重量は空・0 が未確定で通る（WinUI は 0 を未確定とみなす）
  return null;
}

export const lineQuantityError = (category: LineCategory, q: Quantities): string | null =>
  lineQuantityIssue(category, q)?.message ?? null;

const PurchaseLineInput = z
  .object({
    id: Id.nullable(),
    specId: requiredId(LINES_REQUIRED), // 品目を選んでいない明細
    pricingMode: z.enum(["standard", "weight_settlement"]),
    requiresStrictInboundQuantity: z.boolean(),
    quantity: DecimalText,
    grossQuantity: DecimalText,
    inboundQuantity: DecimalText,
    unitPrice: DecimalText.refine((d) => d !== null, DECIMAL_MESSAGE),
    unitPriceTaxMode: z.enum(["exclusive", "inclusive"]),
    taxCategoryId: Id,
    memo: z.string(),
    internalMemo: z.string(),
    auxiliaries: z.array(z.object({ typeId: Id, quantity: DecimalText.transform((d) => d ?? Decimal.ZERO) })),
  })
  .superRefine((line, ctx) => {
    const issue = lineQuantityIssue(line, line);
    if (issue) ctx.addIssue({ code: "custom", message: issue.message, path: [issue.field] });
  });
export type PurchaseLineInput = z.infer<typeof PurchaseLineInput>;

export const SavePurchaseInput = z.object({
  id: Id.nullable(),
  version: Version.nullable(),
  categoryId: Id,
  purchaseDate: z.iso.date(PURCHASE_DATE_REQUIRED),
  deliveryDate: z.iso.date().nullable(),
  partnerId: requiredId(PARTNER_REQUIRED),
  memo: z.string(),
  internalMemo: z.string(),
  lines: z.array(PurchaseLineInput).min(1, LINES_REQUIRED),
  renumberConfirmed: z.boolean(),
  /** 下書きから仕上げるとき。同じトランザクションで下書きを仕上げ済みにする */
  draftId: Id.nullable().optional(),
});
export type SavePurchaseInput = z.infer<typeof SavePurchaseInput>;

export const DeletePurchaseInput = z.object({ id: Id, version: Version });
export type DeletePurchaseInput = z.infer<typeof DeletePurchaseInput>;
