// 責務: settlements 機能の公開面（入力の検証・締めの計算・文言と見せ方・版のスナップショットの形と、server の型）
// server の関数はここから出さない: src/migration（tsx でそのまま走る）がこの入口を読み、server-only が例外になるため（報告の懸念を参照）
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
export type { SettlementFormData } from "./server/settlement-forms";
