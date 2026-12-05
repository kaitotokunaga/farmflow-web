// 責務: 請求／支払の版のスナップショット（印字の正本）の形。設計 §3.9・§4.4.1・§4.4.2
// 金額は整数、数量・単価・税率は十進数の文字列、日付は YYYY-MM-DD
import { z } from "zod";

// 旧データの ID は RFC の版・変種に合わないものがある（固定 ID）ので guid で見る
const uuid = z.guid();
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const decimal = z.string().regex(/^-?\d+(\.\d+)?$/);
const yen = z.number().int();
const text = z.string().nullable();

const header = z.object({
  unitNumber: z.string(),
  side: z.enum(["receivable", "payable"]),
  partnerId: uuid,
  name: z.string(),
  issueDate: date,
  transferDueDate: date.nullable(),
  sealChoice: z.enum(["round", "square", "none"]),
  deliveryStatus: z.enum(["undelivered", "delivered", "needs_redelivery"]),
  memo: text,
  internalMemo: text,
});

const amounts = z.object({
  documentsTotal: yen,
  adjustmentsTotal: yen,
  taxTotal: yen,
  clearingAmount: yen,
  offsetAmount: yen,
  carryoverAmount: yen,
  targetAmount: yen,
  amountUnconfirmed: z.boolean(),
});

const taxBucket = z.object({
  taxCategoryId: uuid,
  name: z.string(),
  ratePercent: decimal,
  taxExcluded: yen,
  taxAmount: yen,
  taxIncluded: yen,
});

const documentRow = z.object({
  documentNumber: z.string(),
  date,
  amountExcludingTax: yen,
  amountUnconfirmed: z.boolean(),
  memo: text,
});

/** 帳票の明細行・調整行（マージと規格表示を当てた後） */
const printLine = z.object({
  kind: z.enum(["line", "merge", "nested", "adjustment"]),
  documentNumber: text,
  date: date.nullable(),
  deliveryDate: date.nullable(),
  name: z.string(),
  supplierName: text,
  signLabel: text,
  quantity: decimal,
  unitName: z.string(),
  unitPrice: decimal,
  unitPriceTaxMode: z.enum(["exclusive", "inclusive"]),
  amountExcludingTax: yen,
  contribution: yen,
  taxRatePercent: decimal.nullable(),
  taxCategoryName: z.string(),
  taxAmount: yen,
  memo: text,
  auxiliaries: z.array(z.object({ name: z.string(), quantity: decimal, unitName: z.string() })),
  amountUnconfirmed: z.boolean(),
});

/** settlement_units.print_layout と同じ形（§4.4.2） */
export const printLayout = z.object({
  mergeGroups: z.array(
    z.object({
      id: uuid,
      sortOrder: z.number().int(),
      displayDate: date.nullable(),
      displayItemId: uuid.nullable(),
      displayPartnerId: uuid.nullable(),
      memo: text,
      showSpec: z.boolean(),
      members: z.array(z.object({ documentId: uuid, lineId: uuid, specId: uuid, sourcePartnerId: uuid.nullable() })),
    }),
  ),
  lineSpecs: z.array(z.object({ documentId: uuid, lineId: uuid, showSpec: z.boolean() })),
});

/** 入力がそろわない旧の版は header・amounts・taxBuckets だけ（§6.4）。残りの 5 キーは揃えて持つか、揃えて持たない */
export const settlementVersionSnapshot = z
  .object({
    format: z.literal(1),
    header,
    amounts,
    taxBuckets: z.array(taxBucket),
    documents: z.array(documentRow).optional(),
    lines: z.array(printLine).optional(),
    adjustments: z.array(printLine).optional(),
    offsets: z.array(z.object({ offsetId: uuid, amount: yen })).optional(),
    printLayout: printLayout.optional(),
  })
  .refine((s) => {
    const parts = [s.documents, s.lines, s.adjustments, s.offsets, s.printLayout];
    return parts.every((p) => p === undefined) || parts.every((p) => p !== undefined);
  }, "documents・lines・adjustments・offsets・printLayout は揃えて持つ");

export type SettlementVersionSnapshot = z.infer<typeof settlementVersionSnapshot>;
export type PrintLayout = z.infer<typeof printLayout>;
