// 責務: 請求書／支払明細書の交付ステータス遷移と、印刷内容の変更判定。WinUI 版 DeliveryStatusRules（FarmFlow.Domain/Services/DeliveryStatusRules.cs）
import { DeliveryStatus } from "../enums/domain-enums";
import type {
  SettlementPrintLineSpec,
  SettlementPrintMergeGroup,
  SettlementUnit,
  SettlementUnitLine,
} from "../entities/inventory-and-settlements";

export function canTransition(from: DeliveryStatus, to: DeliveryStatus): boolean {
  if (from === to) return true;
  switch (from) {
    case DeliveryStatus.Undelivered:
      return to === DeliveryStatus.Delivered;
    case DeliveryStatus.Delivered:
      return to === DeliveryStatus.Undelivered || to === DeliveryStatus.NeedsRedelivery;
    case DeliveryStatus.NeedsRedelivery:
      return to === DeliveryStatus.Delivered;
    default:
      return false;
  }
}

/** unit を書き換える。WinUI 版と同じ。 */
export function trySet(unit: SettlementUnit, to: DeliveryStatus): boolean {
  if (!canTransition(unit.deliveryStatus, to)) return false;
  unit.deliveryStatus = to;
  return true;
}

export const tryMarkDelivered = (unit: SettlementUnit): boolean => trySet(unit, DeliveryStatus.Delivered);

export const tryMarkUndelivered = (unit: SettlementUnit): boolean => trySet(unit, DeliveryStatus.Undelivered);

/** 業務操作ではなくシステム起因で未交付へ戻す（NeedsRedelivery→Undelivered 可）。 */
export function trySystemResetUndelivered(unit: SettlementUnit): boolean {
  if (unit.deliveryStatus === DeliveryStatus.Undelivered) return true;
  unit.deliveryStatus = DeliveryStatus.Undelivered;
  return true;
}

/** 交付済のときだけ再交付必要へ。未交付・既に再交付必要は据え置き。 */
export const tryMarkNeedsRedelivery = (unit: SettlementUnit): boolean =>
  unit.deliveryStatus === DeliveryStatus.Delivered && trySet(unit, DeliveryStatus.NeedsRedelivery);

export const hasBeenDelivered = (status: DeliveryStatus): boolean =>
  status === DeliveryStatus.Delivered || status === DeliveryStatus.NeedsRedelivery;

export function printContentChanged(before: SettlementUnit | null, after: SettlementUnit): boolean {
  if (before === null) return false;
  if (before.name !== after.name) return true;
  if (before.issueDate !== after.issueDate) return true;
  if (before.transferDueDate !== after.transferDueDate) return true;
  if (before.memo !== after.memo) return true;
  if (before.sealChoice !== after.sealChoice) return true;
  if (before.partnerId !== after.partnerId) return true;
  if (!sequenceEqual(before.documentIds, after.documentIds)) return true;
  if (before.documentsTotalExcludingTax !== after.documentsTotalExcludingTax) return true;
  if (before.adjustmentsTotalExcludingTax !== after.adjustmentsTotalExcludingTax) return true;
  if (before.taxTotal !== after.taxTotal) return true;
  if (before.clearingAmount !== after.clearingAmount) return true;
  if (before.offsetAmount !== after.offsetAmount) return true;
  if (before.carryoverAmount !== after.carryoverAmount) return true;
  if (before.targetAmount !== after.targetAmount) return true;
  if (!linesEqual(before.lines, after.lines)) return true;
  if (!mergesEqual(before.printMerges, after.printMerges)) return true;
  if (!lineSpecsEqual(before.printLineSpecs, after.printLineSpecs)) return true;
  return false;
}

function sequenceEqual(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

function linesEqual(a: SettlementUnitLine[], b: SettlementUnitLine[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const x = a[i];
    const y = b[i];
    if (
      x.id !== y.id ||
      x.specId !== y.specId ||
      x.name !== y.name ||
      !x.quantity.eq(y.quantity) ||
      !x.unitPrice.eq(y.unitPrice) ||
      x.sign !== y.sign ||
      x.amountExcludingTax !== y.amountExcludingTax ||
      x.unitPriceTaxMode !== y.unitPriceTaxMode ||
      x.taxCategoryId !== y.taxCategoryId ||
      x.memo !== y.memo
    )
      return false;
  }
  return true;
}

function mergesEqual(a: SettlementPrintMergeGroup[], b: SettlementPrintMergeGroup[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const x = a[i];
    const y = b[i];
    if (
      x.id !== y.id ||
      x.displayDate !== y.displayDate ||
      x.displayItemId !== y.displayItemId ||
      x.displayPartnerId !== y.displayPartnerId ||
      x.memo !== y.memo ||
      x.showSpec !== y.showSpec ||
      x.sortOrder !== y.sortOrder ||
      x.members.length !== y.members.length
    )
      return false;
    for (let m = 0; m < x.members.length; m++) {
      if (x.members[m].documentId !== y.members[m].documentId || x.members[m].lineId !== y.members[m].lineId)
        return false;
    }
  }
  return true;
}

function lineSpecsEqual(a: SettlementPrintLineSpec[], b: SettlementPrintLineSpec[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i].documentId !== b[i].documentId || a[i].lineId !== b[i].lineId || a[i].showSpec !== b[i].showSpec)
      return false;
  }
  return true;
}
