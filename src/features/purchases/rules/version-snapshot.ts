// 責務: 仕入伝票の版のスナップショット（purchase_document_versions.snapshot）の形。数量・単価は十進数の文字列、円は整数、日付は YYYY-MM-DD
import { z } from "zod";

import { Id } from "@/core/id";

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const decimal = z.string().regex(/^-?\d+(\.\d+)?$/);
const text = z.string().nullable();

const auxiliary = z.object({
  auxiliaryQuantityTypeId: Id,
  name: z.string(),
  unitName: z.string(),
  quantity: decimal,
});

const line = z.object({
  id: Id,
  lineNo: z.number().int(),
  specId: Id,
  partnerId: Id,
  grossQuantity: decimal.nullable(),
  quantity: decimal.nullable(),
  unitPrice: decimal,
  unitPriceTaxMode: z.enum(["exclusive", "inclusive"]),
  taxCategoryId: Id,
  lineAmount: z.number().int().nullable(),
  memo: text,
  internalMemo: text,
  fixedAt: z.string().nullable(),
  auxiliaries: z.array(auxiliary),
});

export const PurchaseSnapshot = z.object({
  kind: z.enum(["purchase", "harvest"]),
  documentNumber: z.string(),
  purchaseDate: date,
  deliveryDate: date.nullable(),
  partnerId: Id.nullable(),
  roundingMethod: z.enum(["floor", "ceiling", "round_half_up"]),
  invoiceRegistrationConfirmed: z.boolean(),
  memo: text,
  internalMemo: text,
  settlementUnitId: Id.nullable(),
  voidedAt: z.string().nullable(),
  lines: z.array(line),
});
export type PurchaseSnapshot = z.infer<typeof PurchaseSnapshot>;
