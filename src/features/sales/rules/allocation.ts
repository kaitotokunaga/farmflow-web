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

/** 仕入明細の残り（総重量から、ほかの販売への紐づけを引く）。総重量が無ければ 0 から数える */
export const purchaseRemaining = (gross: Decimal | null, allocatedElsewhere: Decimal): Decimal =>
  (gross ?? Decimal.ZERO).sub(allocatedElsewhere);

type AllocationKey = { salesLineId: string | null; purchaseLineId: string; quantity: Decimal };

/**
 * 確定した明細への保存済みの紐づけ（savedFixed）が、保存後（next）に同じ販売明細・同じ kg で残っていなければ、その仕入の番号。
 * 変わっていなければ null（設計 2026-12-11 §4.3）
 */
export function changedFixedAllocation(
  savedFixed: readonly (AllocationKey & { documentNumber: string })[],
  next: readonly AllocationKey[],
): string | null {
  const kept = (s: AllocationKey) =>
    next.some(
      (n) =>
        n.salesLineId === s.salesLineId &&
        n.purchaseLineId === s.purchaseLineId &&
        n.quantity.compare(s.quantity) === 0,
    );
  return savedFixed.find((s) => !kept(s))?.documentNumber ?? null;
}
