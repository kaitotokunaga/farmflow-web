// 責務: 販売伝票の版のスナップショット（sales_document_versions.snapshot）の形。数量・単価は十進数の文字列、円は整数、日付は YYYY-MM-DD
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

const allocation = z.object({
  purchaseLineId: Id,
  purchaseDocumentNumber: z.string(),
  partnerId: Id,
  quantity: decimal,
});

const line = z.object({
  id: Id,
  lineNo: z.number().int(),
  specId: Id,
  sourcePartnerId: Id.nullable(),
  quantity: decimal,
  unitPrice: decimal,
  unitPriceTaxMode: z.enum(["exclusive", "inclusive"]),
  taxCategoryId: Id,
  surchargeTypeId: Id.nullable(),
  surchargeName: text,
  surchargeUnitPrice: z.number().int().nullable(),
  surchargeAmount: z.number().int().nullable(),
  lineAmount: z.number().int(),
  memo: text,
  internalMemo: text,
  auxiliaries: z.array(auxiliary),
  allocations: z.array(allocation),
});

export const SalesSnapshot = z.object({
  documentNumber: z.string(),
  salesDate: date,
  customerId: Id,
  roundingMethod: z.enum(["floor", "ceiling", "round_half_up"]),
  shippingStatus: z.enum(["pending", "shipped"]),
  memo: text,
  internalMemo: text,
  settlementUnitId: Id.nullable(),
  voidedAt: z.string().nullable(),
  lines: z.array(line),
});
export type SalesSnapshot = z.infer<typeof SalesSnapshot>;
