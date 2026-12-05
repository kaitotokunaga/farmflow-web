// 責務: プレゼンスの対象種別（ADR-0005）。WinUI 版 PresenceTargets（FarmFlow.Domain/PresenceTargets.cs）
import { RoundingTarget } from "./enums/domain-enums";
import { EMPTY_GUID } from "./system-partners";

export const PresenceTargets = {
  Purchase: "purchase",
  Sales: "sales",
  SettlementUnit: "settlement-unit",
  Company: "company",
  /** 組織情報は 1 件のため、Presence の対象 ID に使う固定値。 */
  CompanyId: "00000000-0000-0000-0000-000000000010",
  Partner: "partner",
  ItemCategory: "item-category",
  Item: "item",
  Unit: "unit",
  TaxCategory: "tax-category",
  TaxRate: "tax-rate",
  Rounding: "rounding",
} as const;

export function roundingId(target: RoundingTarget): string {
  switch (target) {
    case RoundingTarget.Payable:
      return "00000000-0000-0000-0000-000000000021";
    case RoundingTarget.Receivable:
      return "00000000-0000-0000-0000-000000000022";
    default:
      return EMPTY_GUID;
  }
}

/** C# の TryRoundingTarget。該当しなければ null。 */
export function tryRoundingTarget(id: string): RoundingTarget | null {
  if (id === roundingId(RoundingTarget.Payable)) return RoundingTarget.Payable;
  if (id === roundingId(RoundingTarget.Receivable)) return RoundingTarget.Receivable;
  return null;
}
