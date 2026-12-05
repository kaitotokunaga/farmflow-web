// 責務: 明細初期単価の解決。例外歴代が無ければ規格単価（SPEC-002）。WinUI 版 UnitPriceService（FarmFlow.Domain/Services/UnitPriceService.cs）
import { Decimal } from "@/core/decimal";
import { EMPTY_GUID } from "../system-partners";
import type { UnitPriceException } from "../entities/masters";
import type { DateOnly } from "@/core/primitives";

export function resolvePurchase(
  exceptions: readonly UnitPriceException[],
  specId: string,
  specPurchaseUnitPrice: Decimal,
  partnerId: string | null,
  asOf: DateOnly,
): Decimal {
  const x = resolve(exceptions, specId, partnerId, asOf);
  return x === null ? specPurchaseUnitPrice : Decimal.fromInt(x.purchaseUnitPrice);
}

export function resolveSales(
  exceptions: readonly UnitPriceException[],
  specId: string,
  specSalesUnitPrice: Decimal,
  partnerId: string,
  asOf: DateOnly,
): Decimal {
  if (partnerId === EMPTY_GUID) return specSalesUnitPrice;
  const x = resolve(exceptions, specId, partnerId, asOf);
  return x === null ? specSalesUnitPrice : Decimal.fromInt(x.salesUnitPrice);
}

/** 適用日が最新の例外。同日が複数なら先に並んでいる方（C# の OrderByDescending は安定）。 */
export function resolve(
  exceptions: readonly UnitPriceException[],
  specId: string,
  partnerId: string | null,
  asOf: DateOnly,
): UnitPriceException | null {
  if (partnerId === null) return null;
  let best: UnitPriceException | null = null;
  for (const x of exceptions) {
    if (x.partnerId !== partnerId || x.specId !== specId || x.effectiveFrom > asOf) continue;
    if (best === null || x.effectiveFrom > best.effectiveFrom) best = x;
  }
  return best;
}
