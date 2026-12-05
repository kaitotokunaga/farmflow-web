// 責務: ホームの仕入／支払・販売／請求カード。計算は PartnerActivity／SettlementBalance に合わせる。WinUI 版 DashboardCashService（FarmFlow.Domain/Services/DashboardCashService.cs）
//     Build の 2 つの多重定義は、partners を省略できる 1 つにした（省略時は PartnerActivityService.ListSummaries）。
import type { AppDataStore } from "../abstractions/app-data-store";
import type { PurchaseDocument, SalesDocument } from "../entities/documents";
import type { SettlementUnit } from "../entities/inventory-and-settlements";
import type { Item, Partner, Spec } from "../entities/masters";
import { InclusionStatus, SettlementUnitKind } from "../enums/domain-enums";
import * as DocumentLineDetailDisplay from "../formatting/document-line-detail-display";
import * as ItemSpecDisplay from "../formatting/item-spec-display";
import {
  createDashboardCashSnapshot,
  createDashboardDocumentRow,
  createDashboardSettlementRow,
  createDashboardUnappliedRow,
} from "../models/read-models";
import type {
  DashboardCashSnapshot,
  DashboardDocumentRow,
  DashboardSettlementRow,
  PartnerActivitySummary,
} from "../models/read-models";
import { isNullOrWhiteSpace } from "@/core/strings";
import * as PartnerActivityService from "./partner-activity-service";
import * as PurchaseWeightService from "./purchase-weight-service";
import * as SettlementBalanceService from "./settlement-balance-service";

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const sumBy = <T>(rows: readonly T[], f: (r: T) => number): number => rows.reduce((s, r) => s + f(r), 0);

export function build(
  store: AppDataStore,
  partners: readonly PartnerActivitySummary[] = PartnerActivityService.listSummaries(store),
): DashboardCashSnapshot {
  const weightUnconfirmedIds = new Set(store.queryWeightUnconfirmedPurchaseIds());

  const purchases = [...store.queryPurchasesUnsettled()]
    .sort((a, b) => cmp(b.purchaseDate, a.purchaseDate) || cmp(a.documentNumber, b.documentNumber))
    .map((p) => toPurchaseRow(store, p, weightUnconfirmedIds));

  const sales = [...store.querySalesUnsettled()]
    .sort((a, b) => cmp(b.salesDate, a.salesDate) || cmp(a.documentNumber, b.documentNumber))
    .map((s) => toSalesRow(store, s));

  const payables = store
    .querySettlementUnitsOpen(SettlementUnitKind.Payable)
    .map((u) => toSettlementRow(store, u, false, weightUnconfirmedIds))
    .filter((r) => r.amountUnconfirmed || r.remainAmount > 0)
    .sort((a, b) => cmp(b.issueDate, a.issueDate) || cmp(a.unitNumber, b.unitNumber));

  const receivables = store
    .querySettlementUnitsOpen(SettlementUnitKind.Receivable)
    .map((u) => toSettlementRow(store, u, true, null))
    .filter((r) => r.remainAmount > 0)
    .sort((a, b) => cmp(b.issueDate, a.issueDate) || cmp(a.unitNumber, b.unitNumber));

  const unappliedPayables = partners
    .filter((p) => p.prepaidBalance > 0)
    .sort((a, b) => b.prepaidBalance - a.prepaidBalance || cmp(a.partnerName, b.partnerName))
    .map((p) =>
      createDashboardUnappliedRow({ partnerId: p.partnerId, partnerName: p.partnerName, amount: p.prepaidBalance }),
    );
  const unappliedReceivables = partners
    .filter((p) => p.depositBalance > 0)
    .sort((a, b) => b.depositBalance - a.depositBalance || cmp(a.partnerName, b.partnerName))
    .map((p) =>
      createDashboardUnappliedRow({ partnerId: p.partnerId, partnerName: p.partnerName, amount: p.depositBalance }),
    );

  const confirmedPurchases = purchases.filter((r) => !r.amountUnconfirmed);
  return createDashboardCashSnapshot({
    unincludedPayableTotal: sumBy(confirmedPurchases, (r) => r.taxExcludedTotal),
    unincludedPayableTaxIncluded: sumBy(confirmedPurchases, (r) => r.taxIncludedTotal),
    unincludedReceivableTotal: sumBy(sales, (r) => r.taxExcludedTotal),
    unincludedReceivableTaxIncluded: sumBy(sales, (r) => r.taxIncludedTotal),
    unpaidPayableTotal: sumBy(
      payables.filter((r) => !r.amountUnconfirmed),
      (r) => r.remainAmount,
    ),
    unpaidPayableUnconfirmedCount: payables.filter((r) => r.amountUnconfirmed).length,
    unpaidReceivableTotal: sumBy(receivables, (r) => r.remainAmount),
    unappliedPayableTotal: sumBy(unappliedPayables, (r) => r.amount),
    unappliedReceivableTotal: sumBy(unappliedReceivables, (r) => r.amount),
    unincludedPurchases: purchases,
    unincludedSales: sales,
    unpaidPayables: payables,
    unpaidReceivables: receivables,
    unappliedPayables,
    unappliedReceivables,
  });
}

function toPurchaseRow(
  store: AppDataStore,
  purchase: PurchaseDocument,
  weightUnconfirmedIds: ReadonlySet<string>,
): DashboardDocumentRow {
  const partner = purchase.defaultPartnerId !== null ? store.findPartner(purchase.defaultPartnerId) : null;
  const weightStatus = PurchaseWeightService.getDocumentWeightStatus(store, purchase);
  const amountUnconfirmed = weightUnconfirmedIds.has(purchase.id);
  const detailLines = formatPurchaseDetail(store, purchase);
  return createDashboardDocumentRow({
    documentId: purchase.id,
    documentNumber: purchase.documentNumber,
    documentDate: purchase.purchaseDate,
    deliveryDate: purchase.deliveryDate,
    partnerName: partner?.name ?? "",
    partnerDetailText: formatPartnerDetail(partner),
    detailLines,
    detailText: DocumentLineDetailDisplay.joinParts(detailLines),
    taxExcludedTotal: purchase.taxExcludedTotal,
    taxIncludedTotal: purchase.taxIncludedTotal,
    amountUnconfirmed,
    inclusionStatus: InclusionStatus.NotIncluded,
    weightStatus,
    isPurchase: true,
  });
}

function toSalesRow(store: AppDataStore, sale: SalesDocument): DashboardDocumentRow {
  const partner = store.findPartner(sale.customerId);
  const detailLines = formatSalesDetail(store, sale);
  return createDashboardDocumentRow({
    documentId: sale.id,
    documentNumber: sale.documentNumber,
    documentDate: sale.salesDate,
    partnerName: partner?.name ?? "",
    partnerDetailText: formatPartnerDetail(partner),
    detailLines,
    detailText: DocumentLineDetailDisplay.joinParts(detailLines),
    taxExcludedTotal: sale.taxExcludedTotal,
    taxIncludedTotal: sale.taxIncludedTotal,
    amountUnconfirmed: false,
    inclusionStatus: InclusionStatus.NotIncluded,
    shippingStatus: sale.shippingStatus,
    isPurchase: false,
  });
}

function toSettlementRow(
  store: AppDataStore,
  unit: SettlementUnit,
  isReceivable: boolean,
  weightUnconfirmedIds: ReadonlySet<string> | null,
): DashboardSettlementRow {
  const amountUnconfirmed =
    !isReceivable && weightUnconfirmedIds !== null && unit.documentIds.some((id) => weightUnconfirmedIds.has(id));
  const remain = amountUnconfirmed ? 0 : Math.max(0, unit.targetAmount - unit.allocatedCashTotal);
  return createDashboardSettlementRow({
    settlementUnitId: unit.id,
    unitNumber: unit.unitNumber,
    issueDate: unit.issueDate,
    name: unit.name,
    partnerName: store.findPartner(unit.partnerId)?.name ?? "",
    targetAmount: unit.targetAmount,
    remainAmount: remain,
    amountUnconfirmed,
    deliveryStatus: unit.deliveryStatus,
    cashDisplayStatus: SettlementBalanceService.toCashDisplayStatusInStore(store, unit),
    isReceivable,
  });
}

function formatPurchaseDetail(
  store: AppDataStore,
  document: PurchaseDocument,
): DocumentLineDetailDisplay.DocumentLineDetailPart[] {
  return document.lines.map((l) => {
    const spec = store.findSpec(l.specId);
    const item = spec === null ? null : store.findItem(spec.itemId);
    const unitName = item === null ? "" : (store.findUnit(item.unitId)?.name ?? "");
    const category = item === null ? null : store.findItemCategory(item.categoryId);
    return DocumentLineDetailDisplay.formatPurchaseLine(
      formatItemLabel(store, item, spec),
      l,
      unitName,
      PurchaseWeightService.showsGrossAndSettlementInDetail(document.kind, category),
    );
  });
}

function formatSalesDetail(
  store: AppDataStore,
  document: SalesDocument,
): DocumentLineDetailDisplay.DocumentLineDetailPart[] {
  return document.lines.map((l) => {
    const spec = store.findSpec(l.specId);
    const item = spec === null ? null : store.findItem(spec.itemId);
    const unitName = item === null ? "" : (store.findUnit(item.unitId)?.name ?? "");
    const supplier = l.sourcePartnerId !== null ? (store.findPartner(l.sourcePartnerId)?.name ?? null) : null;
    return DocumentLineDetailDisplay.formatSalesLine(
      supplier,
      formatItemLabel(store, item, spec),
      l.quantity,
      unitName,
      l.auxiliaries,
    );
  });
}

function formatItemLabel(store: AppDataStore, item: Item | null, spec: Spec | null): string {
  if (item !== null) {
    const category = store.findItemCategory(item.categoryId);
    if (category?.usesSpecs !== true) return isNullOrWhiteSpace(item.name) ? "—" : item.name;
  }
  return ItemSpecDisplay.format(item, spec);
}

function formatPartnerDetail(partner: Partner | null): string {
  if (partner === null) return "";
  const parts: string[] = [];
  if (!isNullOrWhiteSpace(partner.phone)) parts.push(partner.phone!);
  if (!isNullOrWhiteSpace(partner.postalCode)) parts.push(partner.postalCode!);
  if (!isNullOrWhiteSpace(partner.address)) parts.push(partner.address!);
  return parts.join(" / ");
}
