// 責務: purchases 機能の公開面（規則と、読み出し・保存・削除）
export {
  AMOUNT_UNCONFIRMED,
  WEIGHT_STATUS_LABEL,
  containsCategory,
  documentTotals,
  formatLineAmount,
  lineAmount,
  normalizeQuantities,
  totalLines,
  weightStatus,
  type LineCategory,
  type PricingMode,
  type WeightStatus,
} from "./rules/purchase-amounts";
export { formatPurchaseNumber, needsRenumber, periodOf } from "./rules/purchase-number";
export { defaultTaxCategoryId } from "./rules/tax-default";
export {
  DecimalText,
  DeletePurchaseInput,
  SavePurchaseInput,
  lineQuantityError,
  type PurchaseLineInput,
} from "./rules/purchase-input";
export { PurchaseSnapshot } from "./rules/version-snapshot";
export {
  getPurchaseForm,
  listPurchaseCategories,
  listPurchases,
  type PurchaseFormCategory,
  type PurchaseFormData,
  type PurchaseFormDocument,
  type PurchaseFormLine,
  type PurchaseListRow,
} from "./server/purchase-forms";
export { savePurchase } from "./server/save-purchase";
export { deletePurchase } from "./server/delete-purchase";
export { PurchaseList } from "./components/purchase-list";
export { PurchaseForm } from "./components/purchase-form";
