// 責務: 仕入伝票の版のスナップショット（purchase_document_versions.snapshot）の形。数量・単価は十進数の文字列、円は整数、日付は YYYY-MM-DD
import { z } from "zod";

// 旧データの ID は RFC の版・変種に合わないものがある（固定 ID）ので guid で見る
const uuid = z.guid();
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const decimal = z.string().regex(/^-?\d+(\.\d+)?$/);
const text = z.string().nullable();

const auxiliary = z.object({
  auxiliaryQuantityTypeId: uuid,
  name: z.string(),
  unitName: z.string(),
  quantity: decimal,
});

const line = z.object({
  id: uuid,
  lineNo: z.number().int(),
  specId: uuid,
  partnerId: uuid,
  grossQuantity: decimal.nullable(),
  inboundQuantity: decimal,
  quantity: decimal.nullable(),
  unitPrice: decimal,
  unitPriceTaxMode: z.enum(["exclusive", "inclusive"]),
  taxCategoryId: uuid,
  lineAmount: z.number().int().nullable(),
  memo: text,
  internalMemo: text,
  auxiliaries: z.array(auxiliary),
});

export const PurchaseSnapshot = z.object({
  kind: z.enum(["purchase", "harvest"]),
  documentNumber: z.string(),
  purchaseDate: date,
  deliveryDate: date.nullable(),
  partnerId: uuid.nullable(),
  roundingMethod: z.enum(["floor", "ceiling", "round_half_up"]),
  invoiceRegistrationConfirmed: z.boolean(),
  memo: text,
  internalMemo: text,
  settlementUnitId: uuid.nullable(),
  voidedAt: z.string().nullable(),
  lines: z.array(line),
});
export type PurchaseSnapshot = z.infer<typeof PurchaseSnapshot>;
