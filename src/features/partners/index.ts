// 責務: partners 機能の公開面（app が使うもの: 一覧・全体・1 件の集計、ログ、絞り込みの URL 条件、一覧と詳細の画面）。画面の部品は rules/ を直接 import する
export { PartnerActivityDetail } from "./components/partner-activity-detail";
export { PartnerActivityList } from "./components/partner-activity-list";
export {
  parsePartnerListFilter,
  parsePartnerLogFilter,
  toPartnerListQuery,
  toPartnerLogQuery,
} from "./rules/partner-activity";
export {
  getPartnerSummary,
  listPartnerOptions,
  listPartnerSummaries,
  sumPartnerSummaries,
  type PartnerSummary,
  type PartnerTotals,
} from "./server/partner-summaries";
export { listPartnerLogs, type PartnerLogRow } from "./server/partner-logs";
