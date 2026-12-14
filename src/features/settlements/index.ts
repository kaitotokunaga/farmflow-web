// 責務: settlements 機能の公開面（入力の検証・締めの計算・文言と見せ方・版のスナップショットの形と、締め直し・保存・削除・交付・詳細と一覧の読み取り、一覧の画面）。画面の部品は rules/ を直接 import する
export {
  printLayout,
  settlementVersionSnapshot,
  type PrintLayout,
  type SettlementVersionSnapshot,
} from "./rules/version-snapshot";
export {
  closeSettlement,
  formatUnitNumber,
  needsStatusResetWarning,
  type CashProgress,
  type CloseResult,
  type RoundingRuleRow,
  type Side,
  type TaxCategoryRates,
} from "./rules/settlement-close";
export {
  adjustmentAmount,
  CANNOT_UNINVOICE,
  cashLabel,
  cashLockedMessage,
  DEFAULT_SEAL_CHOICE,
  DeleteSettlementUnitInput,
  documentKindLabel,
  firstSaveIssue,
  newSettlementDefaults,
  normalizeTransferDueDate,
  partnerLabel,
  PAYABLE_WEIGHT_BLOCKED,
  printTitle,
  RENUMBER_REQUIRED_MESSAGE,
  SAVE_MESSAGES,
  SaveSettlementUnitInput,
  SELECTION_CHANGED_MESSAGE,
  SetDeliveryStatusInput,
  sideLabel,
  statusResetWarningCopy,
  unitNumberLabel,
  type AdjustmentLine,
} from "./rules/settlement-input";
export { canTransition, DELIVERY_LABEL, type DeliveryStatus } from "./rules/delivery-status";
export { type SourceDocument, type SourceLine } from "./rules/version-content";
export * from "./rules/settlement-text";
export {
  getSettlementForm,
  listSettlementCandidates,
  readStatusResetWarning,
  type SettlementFormData,
} from "./server/settlement-forms";
export { closeSettlementUnit, readCloseSources, readPrintContent } from "./server/close-settlement-unit";
export { saveSettlementUnit } from "./server/save-settlement-unit";
export { voidSettlementUnit } from "./server/void-settlement-unit";
export { setDeliveryStatus } from "./server/set-delivery-status";
export { parseSettlementListFilter, toSettlementListQuery } from "./rules/settlement-list";
export { getSettlementSummary, listSettlementPartners, listSettlementUnits } from "./server/settlement-list";
export { SettlementList } from "./components/settlement-list";
export { SettlementForm } from "./components/settlement-form";
