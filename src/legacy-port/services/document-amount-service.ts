// 責務: 仕入／販売の明細金額とヘッダ合計。WinUI 版 DocumentAmountService（FarmFlow.Domain/Services/DocumentAmountService.cs）
import type { AppDataStore } from "../abstractions/app-data-store";
import { Decimal } from "@/core/decimal";
import { RoundingMethod, UnitPriceTaxMode } from "../enums/domain-enums";
import type { PurchaseDocument, SalesDocument } from "../entities/documents";
import { round } from "./money-rounding";
import {
  isLineWeightUnconfirmed,
  isWeightSettlement,
  resolveCategory,
  syncQuantities,
} from "./purchase-weight-service";

export function computeLineAmount(
  quantity: Decimal,
  unitPrice: Decimal,
  method: RoundingMethod,
  unconfirmed = false,
): number {
  return unconfirmed ? 0 : round(quantity.mul(unitPrice), method);
}

export function computeSalesLineAmount(
  quantity: Decimal,
  unitPrice: Decimal,
  surchargeUnitPrice: number,
  method: RoundingMethod,
): number {
  return round(unitPrice.add(Decimal.fromInt(surchargeUnitPrice)).mul(quantity), method);
}

/** C# と同じく document とその明細を書き換える。 */
export function applySales(document: SalesDocument): void {
  for (const line of document.lines) {
    const surcharge = line.applySurcharge ? line.surchargeUnitPrice : 0;
    line.lineAmount = computeSalesLineAmount(line.quantity, line.unitPrice, surcharge, document.roundingMethod);
    line.surchargeAmount = round(Decimal.fromInt(surcharge).mul(line.quantity), document.roundingMethod);
    line.taxAmount = 0;
    line.lineTotal = line.lineAmount;
  }

  const sum = (mode: UnitPriceTaxMode) =>
    document.lines.filter((l) => l.unitPriceTaxMode === mode).reduce((s, l) => s + l.lineAmount, 0);
  document.taxExcludedTotal = sum(UnitPriceTaxMode.Exclusive);
  document.taxIncludedTotal = sum(UnitPriceTaxMode.Inclusive);
  document.taxAmount = 0;
}

/** C# と同じく document とその明細を書き換える。重量清算の未確定明細は金額 0。 */
export function applyPurchase(store: AppDataStore, document: PurchaseDocument): void {
  for (const line of document.lines) {
    const category = resolveCategory(store, line.specId);
    syncQuantities(line, category, isWeightSettlement(category));
    const unconfirmed = isLineWeightUnconfirmed(line, category);
    line.lineAmount = computeLineAmount(line.quantity, line.unitPrice, document.roundingMethod, unconfirmed);
    line.taxAmount = 0;
    line.lineTotal = line.lineAmount;
  }

  const sum = (mode: UnitPriceTaxMode) =>
    document.lines.filter((l) => l.unitPriceTaxMode === mode).reduce((s, l) => s + l.lineAmount, 0);
  document.taxExcludedTotal = sum(UnitPriceTaxMode.Exclusive);
  document.taxIncludedTotal = sum(UnitPriceTaxMode.Inclusive);
  document.taxAmount = 0;
}
