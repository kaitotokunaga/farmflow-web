// 責務: 設定の利用状況カード（Supabase の容量・転送量）の型と閾値判定。WinUI 版 Usage（FarmFlow.Domain/Models/Usage.cs）
// 注: C# の `long` は number（バイト数は 2^53 未満）。`Percent`／`Level`（計算プロパティ）は同名の関数にした。
import { defaultDateTime } from "@/core/date-only";

/** Supabase プラン。料金表の込み枠表示に使う。 */
export const CloudPlanKind = {
  Unknown: 0,
  Free: 1,
  Pro: 2,
  Team: 3,
  Enterprise: 4,
} as const;
export type CloudPlanKind = (typeof CloudPlanKind)[keyof typeof CloudPlanKind];

/** 利用状況バーの閾値（70% 注意、90% 危険）。 */
export const UsageMeterLevel = {
  Ok: 0,
  Caution: 1,
  Critical: 2,
} as const;
export type UsageMeterLevel = (typeof UsageMeterLevel)[keyof typeof UsageMeterLevel];

/** 容量または転送量の 1 本。 */
export type UsageMeter = {
  key: string;
  title: string;
  usedBytes: number;
  limitBytes: number | null;
  usedLabel: string;
  limitLabel: string;
  hint: string | null;
};

export function createUsageMeter(init: Pick<UsageMeter, "key" | "title"> & Partial<UsageMeter>): UsageMeter {
  return { usedBytes: 0, limitBytes: null, usedLabel: "", limitLabel: "", hint: null, ...init };
}

export const usageMeterPercent = (m: UsageMeter): number =>
  m.limitBytes !== null && m.limitBytes > 0 ? Math.min(100, (m.usedBytes * 100) / m.limitBytes) : 0;

export function usageMeterLevel(m: UsageMeter): UsageMeterLevel {
  if (m.limitBytes === null || m.limitBytes <= 0) return UsageMeterLevel.Ok;
  const ratio = m.usedBytes / m.limitBytes;
  if (ratio >= 0.9) return UsageMeterLevel.Critical;
  if (ratio >= 0.7) return UsageMeterLevel.Caution;
  return UsageMeterLevel.Ok;
}

/** 設定の利用状況カード。取得失敗時も status に理由を載せる。 */
export type UsageSnapshot = {
  fetchedAt: Date;
  plan: CloudPlanKind;
  planLabel: string;
  planFromApi: boolean;
  status: string;
  meters: readonly UsageMeter[];
};

export function createUsageSnapshot(init: Partial<UsageSnapshot> = {}): UsageSnapshot {
  return {
    fetchedAt: defaultDateTime(),
    plan: CloudPlanKind.Unknown,
    planLabel: "不明",
    planFromApi: false,
    status: "",
    meters: [],
    ...init,
  };
}
