// 責務: 請求／支払詳細の N+1 回避用。所属取引を一括解決する。WinUI 版 SettlementDocumentLookup（FarmFlow.Domain/Services/SettlementDocumentLookup.cs）
import type { AppDataStore } from "../abstractions/app-data-store";
import { SettlementUnitKind } from "../enums/domain-enums";
import type { PurchaseDocument, SalesDocument } from "../entities/documents";
import type { SettlementUnit } from "../entities/inventory-and-settlements";

export class SettlementDocumentLookup {
  private readonly purchases = new Map<string, PurchaseDocument>();
  private readonly sales = new Map<string, SalesDocument>();

  findPurchase(id: string): PurchaseDocument | null {
    return this.purchases.get(id) ?? null;
  }

  findSales(id: string): SalesDocument | null {
    return this.sales.get(id) ?? null;
  }

  static forUnit(store: AppDataStore, unit: SettlementUnit): SettlementDocumentLookup {
    return SettlementDocumentLookup.forDocumentIds(store, unit.kind, unit.documentIds);
  }

  static forUnits(store: AppDataStore, units: Iterable<SettlementUnit>): SettlementDocumentLookup {
    const lookup = new SettlementDocumentLookup();
    const purchaseIds = new Set<string>();
    const salesIds = new Set<string>();
    for (const unit of units) {
      const target = unit.kind === SettlementUnitKind.Payable ? purchaseIds : salesIds;
      for (const id of unit.documentIds) target.add(id);
    }
    for (const doc of store.queryPurchasesByIds(purchaseIds)) lookup.purchases.set(doc.id, doc);
    for (const doc of store.querySalesByIds(salesIds)) lookup.sales.set(doc.id, doc);
    return lookup;
  }

  static forDocumentIds(
    store: AppDataStore,
    kind: SettlementUnitKind,
    documentIds: Iterable<string>,
  ): SettlementDocumentLookup {
    const lookup = new SettlementDocumentLookup();
    if (kind === SettlementUnitKind.Payable) {
      for (const doc of store.queryPurchasesByIds(documentIds)) lookup.purchases.set(doc.id, doc);
    } else {
      for (const doc of store.querySalesByIds(documentIds)) lookup.sales.set(doc.id, doc);
    }
    return lookup;
  }
}
