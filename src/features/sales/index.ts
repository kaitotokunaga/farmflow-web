// 責務: sales 機能の公開面（入力の検証と、読み出し・保存・削除・出荷の切替・紐づけ先の候補・版の中身・受注と受注ボード）。画面の部品は rules/ を直接 import する
export { DeleteSalesInput, ORDER_BUNDLE_MAX, SaveSalesInput, SetShippingInput } from "./rules/sales-input";
export { getSalesForm, listSalesCategories, type SalesFormData } from "./server/sales-forms";
export { listAllocationCandidates, type AllocationCandidate } from "./server/allocation-candidates";
export {
  readSalesSnapshot,
  RENUMBER_REQUIRED_MESSAGE,
  SHORTAGE_CONFIRM_REQUIRED_MESSAGE,
  saveSales,
} from "./server/save-sales";
export { deleteSales } from "./server/delete-sales";
export { setShippingStatus } from "./server/set-shipping";
export {
  listSalesCustomers,
  listSalesDocuments,
  listSalesLines,
  type ListPage,
  type SalesDocumentRow,
  type SalesLineRow,
} from "./server/sales-list";
export { parseSalesListFilter, toSalesListQuery } from "./rules/sales-list";
export { DeleteSalesOrderInput, ORDER_COMPLETED_MESSAGE, SaveSalesOrderInput } from "./rules/sales-order";
export type { BoardRow } from "./rules/order-board";
export {
  dropUnselectableOrder,
  ORDER_BUNDLE_CUSTOMER_STOPPED_MESSAGE,
  ORDER_CATEGORY_SUSPENDED_MESSAGE,
  orderPrefill,
  salesFromOrdersState,
} from "./rules/order-prefill";
export {
  countOpenOrders,
  deleteSalesOrder,
  getOrderBoard,
  getOrderFormOptions,
  getSalesOrder,
  getSalesOrders,
  listOpenOrders,
  saveSalesOrder,
  type OpenOrderRow,
} from "./server/sales-orders";
export { SalesList } from "./components/sales-list";
export { SalesForm } from "./components/sales-form";
export { OrderForm } from "./components/order-form";
export { OrderBoard } from "./components/order-board";
