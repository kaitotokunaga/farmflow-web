// 責務: 販売の入力（保存・削除・出荷の切替）の検証。画面とサーバーで同じものを使う。数量は十進数の文字列で受け、空は null
import { z } from "zod";

import { Decimal } from "@/core/decimal";
import { DECIMAL_MESSAGE, DecimalText, Version } from "@/core/decimal-text";
import { Id, requiredId } from "@/core/id";

import { allocationTotal } from "./allocation";

const INT32_MAX = Decimal.fromInt(2_147_483_647);
const SURCHARGE_MIN = Decimal.fromInt(-1_000_000_000);
export const SURCHARGE_PRICE_MESSAGE = "加算単価は -1,000,000,000 以上の整数で入力してください。";
export const SALES_DATE_REQUIRED = "販売日は必須です。";
export const CUSTOMER_REQUIRED = "得意先は必須です。";
export const SOURCE_PARTNER_REQUIRED = "仕入先は必須です。";
export const SALES_LINE_REQUIRED = "明細に区分・品目を入力してください。";
export const SALES_QUANTITY_MESSAGE = "明細に数量（0以外）を入力してください。";
/** 読むだけの販売の文言（画面に出し、サーバーは保存・削除・出荷の切替を拒む） */
export const SALES_VOIDED_MESSAGE = "この販売は削除されています。";
/** 保存で確認が要るときのサーバーの文言。画面はこの文言で確認のダイアログを出して送り直す */
export const RENUMBER_REQUIRED_MESSAGE = "番号の付け直しの確認が要ります";
export const SHORTAGE_CONFIRM_REQUIRED_MESSAGE = "在庫不足の確認が要ります";
/** 1 件の販売にまとめられる受注の数の上限（URL の長さ。設計 2026-12-22-orders-bundle） */
export const ORDER_BUNDLE_MAX = 50;
/** 2 件以上の受注をまとめた販売で、販売の得意先が受注と違うとき */
export const ORDER_CUSTOMER_MISMATCH_MESSAGE = "受注と得意先が違います。受注を選び直してください。";

export const ALLOCATION_REQUIRED_MESSAGE = "仕入を選ぶか、［紐づけない］にしてください。";
export const allocationTotalMessage = (total: string, quantity: string, unit: string) =>
  `紐づけた重量の合計（${total}${unit}）を明細の重量（${quantity}${unit}）と同じにしてください。`;
export const ALLOCATION_DUPLICATE_MESSAGE = "同じ仕入の明細は 1 回だけ選べます。";
export const ALLOCATION_QUANTITY_MESSAGE = "紐づける重量は 0 より大きい値を入れてください。";
export const ALLOCATION_NEGATIVE_LINE_MESSAGE = "重量が負の明細は紐づけられません。［紐づけない］にしてください。";
export const ALLOCATION_SPEC_MISMATCH_MESSAGE =
  "選んだ仕入の明細が、この明細と同じ規格ではありません。選び直してください。";
export const ALLOCATION_VOIDED_MESSAGE = "選んだ仕入は削除されています。選び直してください。";
export const ALLOCATION_FIXED_MESSAGE = "選んだ仕入の明細は確定しています。選び直すか、確定を取り消してください。";
export const fixedAllocationMessage = (documentNumber: string) =>
  `仕入 ${documentNumber} の明細は確定しているため、この紐づけは変えられません。`;

const SalesLineInput = z
  .object({
    id: Id.nullable(),
    categoryId: requiredId(SALES_LINE_REQUIRED),
    specId: requiredId(SALES_LINE_REQUIRED),
    quantity: DecimalText,
    unitPrice: DecimalText.refine((d) => d !== null, DECIMAL_MESSAGE),
    unitPriceTaxMode: z.enum(["exclusive", "inclusive"]),
    taxCategoryId: Id,
    surchargeTypeId: Id.nullable(),
    // 空 = 加算なし。DB は int4、WinUI は -1,000,000,000 から（負可）の整数
    surchargeUnitPrice: DecimalText.refine(
      (d) => d === null || (!d.toKey().includes(".") && d.compare(SURCHARGE_MIN) >= 0 && d.compare(INT32_MAX) <= 0),
      SURCHARGE_PRICE_MESSAGE,
    ),
    sourcePartnerId: Id.nullable(),
    memo: z.string(),
    internalMemo: z.string(),
    auxiliaries: z.array(z.object({ typeId: Id, quantity: DecimalText.transform((d) => d ?? Decimal.ZERO) })),
    allocate: z.boolean(),
    allocations: z.array(z.object({ purchaseLineId: Id, quantity: DecimalText.transform((d) => d ?? Decimal.ZERO) })),
  })
  .superRefine((line, ctx) => {
    if (line.quantity === null || line.quantity.isZero())
      ctx.addIssue({ code: "custom", message: SALES_QUANTITY_MESSAGE, path: ["quantity"] });
  });
export type SalesLineInput = z.infer<typeof SalesLineInput>;

export const SaveSalesInput = z.object({
  id: Id.nullable(),
  version: Version.nullable(),
  salesDate: z.iso.date(SALES_DATE_REQUIRED),
  customerId: requiredId(CUSTOMER_REQUIRED),
  memo: z.string(),
  internalMemo: z.string(),
  lines: z.array(SalesLineInput).min(1, SALES_LINE_REQUIRED),
  renumberConfirmed: z.boolean(),
  shortageConfirmed: z.boolean(),
  /** 受注から販売にするとき（新規だけ。まとめるのは 50 件まで）。保存と同じトランザクションで受注を全部済みにする */
  orderIds: z
    // 小文字にそろえる: 重複を大文字・小文字の違いですり抜けさせず、保存のロックの順（文字列の順）を Postgres の uuid の順と合わせる
    .array(Id.transform((id) => id.toLowerCase()))
    .max(ORDER_BUNDLE_MAX)
    .refine((ids) => new Set(ids).size === ids.length)
    .default([]),
});
export type SaveSalesInput = z.infer<typeof SaveSalesInput>;

export const DeleteSalesInput = z.object({ id: Id, version: Version });
export type DeleteSalesInput = z.infer<typeof DeleteSalesInput>;

export const SetShippingInput = z.object({ id: Id, version: Version, status: z.enum(["pending", "shipped"]) });
export type SetShippingInput = z.infer<typeof SetShippingInput>;

export type SalesLineCategory = {
  pricingMode: "standard" | "weight_settlement";
  splitInventoryBySupplier: boolean;
  tracksInventory: boolean;
  /** 重量の単位名（紐づけの合計の文言用）。無ければ kg */
  unitName?: string;
};

/** 区分によって決まる明細の誤り（欄ごと）。サーバーは DB から引いた区分で同じ検査を繰り返す。紐づけは重量清算の区分だけで意味を持つ */
export function salesLineIssues(
  category: SalesLineCategory,
  line: Pick<SalesLineInput, "quantity" | "allocate" | "allocations" | "sourcePartnerId">,
): { field: string; message: string }[] {
  const allocating = category.pricingMode === "weight_settlement" && line.allocate;
  if (!allocating) {
    return category.splitInventoryBySupplier && line.sourcePartnerId === null
      ? [{ field: "sourcePartnerId", message: SOURCE_PARTNER_REQUIRED }]
      : [];
  }
  const quantity = line.quantity ?? Decimal.ZERO;
  if (quantity.sign() < 0) return [{ field: "allocate", message: ALLOCATION_NEGATIVE_LINE_MESSAGE }];
  if (line.allocations.length === 0) return [{ field: "allocations", message: ALLOCATION_REQUIRED_MESSAGE }];
  const issues: { field: string; message: string }[] = [];
  line.allocations.forEach((a, i) => {
    if (a.quantity.sign() <= 0)
      issues.push({ field: `allocations.${i}.quantity`, message: ALLOCATION_QUANTITY_MESSAGE });
  });
  const ids = line.allocations.map((a) => a.purchaseLineId);
  if (new Set(ids).size !== ids.length) issues.push({ field: "allocations", message: ALLOCATION_DUPLICATE_MESSAGE });
  const total = allocationTotal(line.allocations);
  if (!total.eq(quantity))
    issues.push({
      field: "allocations",
      message: allocationTotalMessage(total.toKey(), quantity.toKey(), category.unitName ?? "kg"),
    });
  return issues;
}
