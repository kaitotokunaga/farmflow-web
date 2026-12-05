// 責務: ホーム実績の当日／週次（月曜始まり）／月次のカレンダー範囲。WinUI 版 DashboardPeriodRules（FarmFlow.Domain/Services/DashboardPeriodRules.cs）
import { addDays, addMonths, dayOfWeek } from "@/core/date-only";
import { DashboardPeriod } from "../enums/domain-enums";
import type { DateOnly } from "@/core/primitives";

/** today は必須（C# は省略時に今日を取るが、domain は現在時刻を使わない）。 */
export function resolve(period: DashboardPeriod, today: DateOnly): { from: DateOnly; to: DateOnly; label: string } {
  switch (period) {
    case DashboardPeriod.Week: {
      const from = addDays(today, -((dayOfWeek(today) + 6) % 7));
      return { from, to: addDays(from, 6), label: "週次" };
    }
    case DashboardPeriod.Month: {
      const from = today.slice(0, 8) + "01";
      return { from, to: addDays(addMonths(from, 1), -1), label: "月次" };
    }
    default:
      return { from: today, to: today, label: "当日" };
  }
}
