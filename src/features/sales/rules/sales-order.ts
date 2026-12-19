// 責務: 受注（販売の下書き）の入力の検証と文言。設計 2026-12-20-sales-orders §4.2・§4.6
import { z } from "zod";

import type { Decimal } from "@/core/decimal";
import { DecimalText } from "@/core/decimal-text";
import { Id, requiredId } from "@/core/id";

import { CUSTOMER_REQUIRED } from "./sales-input";

export const ORDER_COMPLETED_MESSAGE = "この受注はもう販売になっています。";
export const ORDER_CATEGORY_REQUIRED = "区分を選んでください。";
export const ORDER_SPEC_REQUIRED = "品目を選んでください。";
export const ORDER_QUANTITY_MESSAGE = "数量は 0 より大きい値を入れてください。";

/** 得意先・区分・規格は必須。数量の空は null（数量未定）、予定日の空は null */
export const SaveSalesOrderInput = z.object({
  id: Id.nullable(),
  partnerId: requiredId(CUSTOMER_REQUIRED),
  categoryId: requiredId(ORDER_CATEGORY_REQUIRED),
  specId: requiredId(ORDER_SPEC_REQUIRED),
  quantity: DecimalText.refine((d) => d === null || d.sign() > 0, ORDER_QUANTITY_MESSAGE),
  dueDate: z.preprocess((v) => (v === "" ? null : v), z.iso.date().nullable()),
  memo: z.string(),
});
export type SaveSalesOrderInput = z.infer<typeof SaveSalesOrderInput>;

export const DeleteSalesOrderInput = z.object({ id: Id });
export type DeleteSalesOrderInput = z.infer<typeof DeleteSalesOrderInput>;

/** 一覧の数量。受注 1 件の値なので丸めない */
export const orderQuantityText = (quantity: Decimal | null, unitName: string) =>
  quantity === null ? "数量未定" : `${quantity.toKey()}${unitName}`;
