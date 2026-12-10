// 責務: 販売明細と仕入明細の紐づけ（重量清算）の数量の規則。画面の初期値と残りの計算
import { Decimal } from "@/core/decimal";

/** 紐づけを足したときの初期の重量。min(仕入の残り, 明細の重量 − 紐づけ済み)。0 以下は null（足さない） */
export function initialAllocationQuantity(
  remaining: Decimal,
  lineQuantity: Decimal,
  allocatedSoFar: Decimal,
): Decimal | null {
  const need = lineQuantity.sub(allocatedSoFar);
  const q = remaining.compare(need) <= 0 ? remaining : need;
  return q.sign() > 0 ? q : null;
}

export const allocationTotal = (allocs: readonly { quantity: Decimal }[]): Decimal =>
  allocs.reduce((sum, a) => sum.add(a.quantity), Decimal.ZERO);

/** 仕入明細の残り。総重量が無ければ入庫重量で数え、ほかの販売への紐づけを引く */
export const purchaseRemaining = (gross: Decimal | null, inbound: Decimal, allocatedElsewhere: Decimal): Decimal =>
  (gross ?? inbound).sub(allocatedElsewhere);
