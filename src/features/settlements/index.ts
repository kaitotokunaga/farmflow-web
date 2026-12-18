// 責務: settlements 機能の公開面（他の機能・app が使うものだけ: 入力の検証・版のスナップショットの形・締め直し・保存・削除・交付・詳細と一覧と入出金の内容の読み取り・締め待ちと自動作成・入金／出金の登録と未充当の充当・返金・取消・修正、相殺の選択と取消・繰越の取込・仕入と販売の相殺の超過の確認、精算の表の読み取りと精算、帳票の読み取りと紙面、画面）。画面の部品は rules/ を直接 import する
export { settlementVersionSnapshot } from "./rules/version-snapshot";
export {
  DeleteSettlementUnitInput,
  SavePrintLayoutInput,
  SaveSettlementUnitInput,
  SetDeliveryStatusInput,
  statusResetWarningCopy,
} from "./rules/settlement-input";
export { type SourceDocument } from "./rules/version-content";
export {
  getCashEntryDetail,
  getSettlementForm,
  listSettlementCandidates,
  readOffsetGuard,
  readStatusResetWarning,
  type CashEntryDetail,
  type PrintLayoutOptions,
} from "./server/settlement-forms";
export { closeSettlementUnit } from "./server/close-settlement-unit";
export { saveSettlementUnit } from "./server/save-settlement-unit";
export { voidSettlementUnit } from "./server/void-settlement-unit";
export { setDeliveryStatus } from "./server/set-delivery-status";
export { savePrintLayout } from "./server/save-print-layout";
export { getPrintDocument, type PrintDocumentResult } from "./server/print-document";
export { printWeightUnconfirmed } from "./rules/print-text";
export { PrintSheet } from "./components/print-sheet";
export { PrintToolbar } from "./components/print-toolbar";
export { parseSettlementListFilter, toSettlementListQuery } from "./rules/settlement-list";
export {
  countSettlementUnitsByStatus,
  getSettlementSummary,
  listSettlementPartners,
  listSettlementUnits,
} from "./server/settlement-list";
export { SettlementList } from "./components/settlement-list";
export { SettlementForm } from "./components/settlement-form";
export { AutoCreateInput, parseClosingQuery } from "./rules/auto-create";
export { countUnpricedLines, listPendingClose } from "./server/pending-close";
export { autoCreateSettlementUnits } from "./server/auto-create-settlement-units";
export { PendingClose } from "./components/pending-close";
export {
  ApplyPartnerBalanceInput,
  CancelCashEntryInput,
  cashEntrySeen,
  PostCashInput,
  RefundPartnerBalanceInput,
  ReplaceCashEntryInput,
} from "./rules/cash";
export { postCash } from "./server/post-cash";
export { applyPartnerBalance } from "./server/apply-partner-balance";
export { refundPartnerBalance } from "./server/refund-partner-balance";
export { cancelCashEntry } from "./server/cancel-cash-entry";
export { CancelOffsetInput, EXCESS_OFFSET_WARNING, SelectOffsetsInput } from "./rules/offsets";
export { selectOffsets } from "./server/select-offsets";
export { cancelOffset } from "./server/cancel-offset";
export { ImportCarryoversInput } from "./rules/carryover";
export { importCarryovers } from "./server/import-carryovers";
export { replaceCashEntry } from "./server/replace-cash-entry";
export { CashEditDialog } from "./components/cash-edit-dialog";
export { RefundDialog } from "./components/refund-dialog";
export { getSettlementBoardPartner, listSettlementBoard } from "./server/settlement-board";
export { parseSettleQuery, SettlePartnerInput, type SettleResult } from "./rules/settle-partner";
export { settlePartner } from "./server/settle-partner";
export { SettleBoard } from "./components/settle-board";
