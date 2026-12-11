// 責務: inventory 機能の公開面（在庫画面、在庫のカード・絞り込みの候補・変化ログの読み出しと、URL の条件）
export { InventoryPage } from "./components/inventory-page";
export {
  getInventoryFilterOptions,
  listInventoryCards,
  type InventoryCard,
  type InventoryFilterOptions,
  type Option,
  type StockBar,
} from "./server/inventory-cards";
export { getInventoryLog, type InventoryLog, type InventoryLogRow } from "./server/inventory-log";
export {
  parseInventoryQuery,
  toInventoryQuery,
  type InventoryFilter,
  type InventoryLogQuery,
  type InventoryMode,
  type LogKind,
} from "./rules/inventory-query";
export type { StockStatus } from "./rules/stock-level";
export type { AuxAmount, MovementKind } from "./rules/inventory-text";
