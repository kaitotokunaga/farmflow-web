// 責務: 仕入の重量清算（総数量／入庫数量／清算数量・未確定判定・在庫寄与）。WinUI 版 PurchaseWeightService（FarmFlow.Domain/Services/PurchaseWeightService.cs）
import type { AppDataStore } from "../abstractions/app-data-store";
import { Decimal } from "@/core/decimal";
import { PurchaseKind, PurchasePricingMode, PurchaseWeightStatus, SettlementUnitKind } from "../enums/domain-enums";
import type { PurchaseDocument, PurchaseLine } from "../entities/documents";
import type { SettlementUnit } from "../entities/inventory-and-settlements";
import type { ItemCategory } from "../entities/masters";

export const isWeightSettlement = (category: ItemCategory | null): boolean =>
  category?.purchasePricingMode === PurchasePricingMode.WeightSettlement;

/** 仕入一覧などの詳細列で総重量と清算重量を出すか。収穫は数量のみ。 */
export const showsGrossAndSettlementInDetail = (documentKind: PurchaseKind, category: ItemCategory | null): boolean =>
  documentKind === PurchaseKind.Purchase && isWeightSettlement(category);

/** 重量清算かつ清算数量（quantity）未入力。 */
export const isLineWeightUnconfirmed = (line: PurchaseLine, category: ItemCategory | null): boolean =>
  isWeightSettlement(category) && line.quantity.isZero();

export function resolveCategory(store: AppDataStore, specId: string): ItemCategory | null {
  const spec = store.findSpec(specId);
  if (spec === null) return null;
  const item = store.findItem(spec.itemId);
  return item === null ? null : store.findItemCategory(item.categoryId);
}

export const isLineWeightUnconfirmedInStore = (store: AppDataStore, line: PurchaseLine): boolean =>
  isLineWeightUnconfirmed(line, resolveCategory(store, line.specId));

export function getDocumentWeightStatus(store: AppDataStore, document: PurchaseDocument): PurchaseWeightStatus {
  if (document.kind !== PurchaseKind.Purchase) return PurchaseWeightStatus.NotApplicable;

  let hasWeightLine = false;
  for (const line of document.lines) {
    const category = resolveCategory(store, line.specId);
    if (!isWeightSettlement(category)) continue;
    hasWeightLine = true;
    if (isLineWeightUnconfirmed(line, category)) return PurchaseWeightStatus.Unconfirmed;
  }
  return hasWeightLine ? PurchaseWeightStatus.Confirmed : PurchaseWeightStatus.NotApplicable;
}

export const isDocumentWeightUnconfirmed = (store: AppDataStore, document: PurchaseDocument): boolean =>
  getDocumentWeightStatus(store, document) === PurchaseWeightStatus.Unconfirmed;

export function isPayableWeightUnconfirmed(store: AppDataStore, unit: SettlementUnit): boolean {
  if (unit.kind !== SettlementUnitKind.Payable) return false;
  return unit.documentIds
    .map((id) => store.findPurchase(id))
    .some((d) => d !== null && d.kind === PurchaseKind.Purchase && isDocumentWeightUnconfirmed(store, d));
}

/** 在庫への仕入寄与量（常に入庫数量）。 */
export const inventoryContribution = (line: PurchaseLine): Decimal => line.inboundQuantity;

export const inventoryContributionInStore = (store: AppDataStore, line: PurchaseLine): Decimal =>
  inventoryContribution(line);

/** 標準／厳密OFF時の数量同期（総数量・入庫数量・清算数量）。line を書き換える。 */
export function syncQuantities(line: PurchaseLine, category: ItemCategory | null, weightSettlement: boolean): void {
  if (!weightSettlement) {
    line.grossQuantity = line.quantity;
    line.inboundQuantity = line.quantity;
    return;
  }
  if (category?.requiresStrictInboundQuantity !== true) {
    line.inboundQuantity = line.grossQuantity ?? Decimal.ZERO;
  }
}
