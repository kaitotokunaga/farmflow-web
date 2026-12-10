// 責務: 販売明細の金額。(単価 + 加算単価) × 数量を一度だけ丸める。WinUI 版 DocumentAmountService（販売）と同じ結果
import type { Decimal } from "@/core/decimal";
import { Decimal as D } from "@/core/decimal";
import { roundYen, type RoundingMethod } from "@/core/money-rounding";

/** 加算単価（円。無ければ null）を単価に足してから数量を掛け、端数処理は一度だけ */
export function salesLineAmount(
  quantity: Decimal,
  unitPrice: Decimal,
  surchargeUnitPrice: number | null,
  method: RoundingMethod,
): number {
  const price = surchargeUnitPrice === null ? unitPrice : unitPrice.add(D.fromInt(surchargeUnitPrice));
  return roundYen(quantity.mul(price), method);
}

/** 加算の金額。加算単価 × 数量を一度丸める（WinUI DocumentAmountService の SurchargeAmount） */
export const salesSurchargeAmount = (quantity: Decimal, surchargeUnitPrice: number, method: RoundingMethod): number =>
  roundYen(quantity.mul(D.fromInt(surchargeUnitPrice)), method);
