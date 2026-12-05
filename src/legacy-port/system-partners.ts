// 責務: システム用取引先の固定 ID。WinUI 版 SystemPartners（FarmFlow.Domain/SystemPartners.cs）

/** C# の `Guid.Empty`（Web 版のみ。ID 未設定の既定値）。 */
export const EMPTY_GUID = "00000000-0000-0000-0000-000000000000";

export const SystemPartners = {
  /** 自社（収穫の仕入先）。文書ナビ用の Guid.Empty（新規）と衝突しないよう ID0 相当として 1 を使う。 */
  CompanyPartnerId: "00000000-0000-0000-0000-000000000001",
} as const;
