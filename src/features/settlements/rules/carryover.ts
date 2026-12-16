// 責務: 入金繰越額（F-052）。充当日が入金日より後の充当の合計。WinUI 版 SettlementBalanceService.ComputeCashCarryoverApplied と同じ結果。純粋関数だけ
import type { UnitAllocation } from "./cash";
import type { Side } from "./settlement-close";

/** 取り消していない正の入金から、入金日より後の日に充てた額の合計（請求／支払の充当は同じ side の入金だけなので値は 1 つ） */
export const cashCarryoverApplied = (
  allocations: readonly Pick<
    UnitAllocation,
    "entryDate" | "allocationDate" | "amount" | "entryAmount" | "entryCancelled"
  >[],
): number =>
  allocations
    .filter((a) => !a.entryCancelled && a.entryAmount > 0 && a.allocationDate > a.entryDate)
    .reduce((sum, a) => sum + a.amount, 0);

export const cashCarryoverLabel = (side: Side): string => (side === "receivable" ? "入金繰越額" : "支払繰越額");
