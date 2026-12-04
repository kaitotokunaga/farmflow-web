// 責務: 調整項目区分は標準の金額計算だけにする規則（在庫・重量清算などが混ざると帳尻が合わなくなる）。WinUI 版 ItemCategoryRules（FarmFlow.Domain/Services/ItemCategoryRules.cs）
import { PurchasePricingMode } from "../enums/domain-enums";
import type { ItemCategory } from "../entities/masters";

/** category を書き換える。WinUI 版と同じ。 */
export function applySettlementAdjustmentExclusive(category: ItemCategory): void {
  if (!category.allowsSettlementAdjustment) return;
  category.purchasePricingMode = PurchasePricingMode.Standard;
  category.allowsOwnHarvest = false;
  category.usesSpecs = false;
  category.printSpecOnDocuments = false;
  category.tracksInventory = false;
  category.splitInventoryBySupplier = false;
  category.allowsSurcharge = false;
  category.allowsAuxiliaryQuantity = false;
  category.requiresStrictInboundQuantity = false;
}
