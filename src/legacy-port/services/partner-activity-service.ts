// 責務: 取引先一覧の未入金／未出金／請求未確定／支払未確定／未充当／支払総額／請求総額とログ。WinUI 版 PartnerActivityService（FarmFlow.Domain/Services/PartnerActivityService.cs）
//     ListLogs の 2 つの多重定義は、kinds に単一の区分か配列を受ける 1 つにした。Guid の並びは小文字 16 進の文字列順（C# の Guid.CompareTo と同じ）。
import type { AppDataStore } from "../abstractions/app-data-store";
import { Decimal, formatN0 } from "@/core/decimal";
import type { PurchaseDocument, SalesDocument } from "../entities/documents";
import type { SettlementEntry } from "../entities/inventory-and-settlements";
import type { Item, Partner, Spec } from "../entities/masters";
import {
  PartnerActivityLogKind,
  PartnerBalanceKind,
  SettlementEntryKind,
  SettlementUnitKind,
} from "../enums/domain-enums";
import * as DocumentLineDetailDisplay from "../formatting/document-line-detail-display";
import * as ItemSpecDisplay from "../formatting/item-spec-display";
import * as ListOrder from "../formatting/list-order";
import { createPartnerActivityLogRow, createPartnerActivitySummary } from "../models/read-models";
import type { PartnerActivityLogRow, PartnerActivitySummary } from "../models/read-models";
import type { DateOnly } from "@/core/primitives";
import { isNullOrWhiteSpace } from "@/core/strings";
import { EMPTY_GUID } from "../system-partners";
import * as DocumentTotalsDisplay from "./document-totals-display";
import * as PurchaseWeightService from "./purchase-weight-service";
import * as SettlementBalanceService from "./settlement-balance-service";

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const sumBy = <T>(rows: readonly T[], f: (r: T) => number): number => rows.reduce((s, r) => s + f(r), 0);

export const listSummaries = (store: AppDataStore): readonly PartnerActivitySummary[] =>
  store.queryPartnerActivitySummaries();

/** Query を取引先ごとに走査する。InMemory と突合用。 */
export function computeSummariesFromQueries(store: AppDataStore): PartnerActivitySummary[] {
  return ListOrder.partners(store.partners.filter((p) => !p.isSystemCompany && !p.isSuspended)).map((p) =>
    buildSummary(store, p),
  );
}

export const sumAll = (store: AppDataStore): PartnerActivitySummary => sum(listSummaries(store));

export const sum = (rows: readonly PartnerActivitySummary[]): PartnerActivitySummary =>
  createPartnerActivitySummary({
    partnerName: "全体",
    receivableOpen: sumBy(rows, (r) => r.receivableOpen),
    payableOpen: sumBy(rows, (r) => r.payableOpen),
    unassignedReceivableTaxExcluded: sumBy(rows, (r) => r.unassignedReceivableTaxExcluded),
    unassignedReceivableTaxIncluded: sumBy(rows, (r) => r.unassignedReceivableTaxIncluded),
    unassignedPayableTaxExcluded: sumBy(rows, (r) => r.unassignedPayableTaxExcluded),
    unassignedPayableTaxIncluded: sumBy(rows, (r) => r.unassignedPayableTaxIncluded),
    depositBalance: sumBy(rows, (r) => r.depositBalance),
    prepaidBalance: sumBy(rows, (r) => r.prepaidBalance),
    purchaseCount: sumBy(rows, (r) => r.purchaseCount),
    payableTargetTotal: sumBy(rows, (r) => r.payableTargetTotal),
    salesCount: sumBy(rows, (r) => r.salesCount),
    receivableTargetTotal: sumBy(rows, (r) => r.receivableTargetTotal),
  });

export function findSummary(store: AppDataStore, partnerId: string): PartnerActivitySummary | null {
  const partner = store.findPartner(partnerId);
  return partner === null || partner.isSystemCompany ? null : buildSummary(store, partner);
}

/** kinds は単一の区分・区分の配列・null（絞らない）。 */
export function listLogs(
  store: AppDataStore,
  partnerId: string,
  kinds: PartnerActivityLogKind | readonly PartnerActivityLogKind[] | null = null,
  from: DateOnly | null = null,
  to: DateOnly | null = null,
): PartnerActivityLogRow[] {
  const kindList = kinds === null ? null : typeof kinds === "number" ? [kinds] : kinds;
  const rows: PartnerActivityLogRow[] = [];

  for (const purchase of store.queryPurchasesForPartner(partnerId)) {
    const detailLines = formatPurchaseDetail(store, purchase);
    rows.push(
      createPartnerActivityLogRow({
        kind: PartnerActivityLogKind.Purchase,
        date: purchase.purchaseDate,
        number: purchase.documentNumber,
        title: "仕入",
        deliveryDate: purchase.deliveryDate,
        detailLines,
        detailText: DocumentLineDetailDisplay.joinParts(detailLines),
        amount: purchase.taxExcludedTotal,
        amountText: formatPurchaseLogAmount(store, purchase),
        memo: purchase.memo,
        documentId: purchase.id,
        createdAt: purchase.createdAt,
      }),
    );
  }

  for (const sale of store.querySalesForPartner(partnerId)) {
    const detailLines = formatSalesDetail(store, sale, null);
    rows.push(
      createPartnerActivityLogRow({
        kind: PartnerActivityLogKind.Sales,
        date: sale.salesDate,
        number: sale.documentNumber,
        title: "販売",
        detailLines,
        detailText: DocumentLineDetailDisplay.joinParts(detailLines),
        amount: sale.taxExcludedTotal,
        amountText: DocumentTotalsDisplay.format(sale.taxExcludedTotal, sale.taxIncludedTotal),
        memo: sale.memo,
        documentId: sale.id,
        createdAt: sale.createdAt,
      }),
    );
  }

  for (const sale of store.querySalesForSourcePartner(partnerId)) {
    if (!sale.lines.some((l) => l.sourcePartnerId === partnerId)) continue;
    const detailLines = formatSalesDetail(store, sale, partnerId);
    rows.push(
      createPartnerActivityLogRow({
        kind: PartnerActivityLogKind.Issue,
        date: sale.salesDate,
        number: sale.documentNumber,
        title: "出庫",
        detailLines,
        detailText: DocumentLineDetailDisplay.joinParts(detailLines),
        amount: 0,
        amountText: "—",
        memo: sale.memo,
        documentId: sale.id,
        createdAt: sale.createdAt,
      }),
    );
  }

  for (const unit of store.querySettlementUnitsForPartner(partnerId)) {
    const isReceivable = unit.kind === SettlementUnitKind.Receivable;
    rows.push(
      createPartnerActivityLogRow({
        kind: isReceivable ? PartnerActivityLogKind.Receivable : PartnerActivityLogKind.Payable,
        date: unit.issueDate,
        number: unit.unitNumber,
        title: isReceivable ? "請求" : "支払",
        amount: unit.targetAmount,
        amountText: formatYen(unit.targetAmount),
        memo: unit.memo,
        settlementUnitId: unit.id,
        unitKind: unit.kind,
      }),
    );
  }

  for (const entry of store.querySettlementsForPartner(partnerId)) rows.push(toEntryLog(store, entry));

  return rows
    .filter(
      (r) =>
        (kindList === null || kindList.length === 0 || kindList.includes(r.kind)) &&
        (from === null || r.date >= from) &&
        (to === null || r.date <= to),
    )
    .sort(
      (a, b) =>
        cmp(b.date, a.date) ||
        sameDayRank(b.kind) - sameDayRank(a.kind) ||
        b.createdAt.getTime() - a.createdAt.getTime() ||
        cmp(
          b.settlementEntryId ?? b.documentId ?? b.settlementUnitId ?? EMPTY_GUID,
          a.settlementEntryId ?? a.documentId ?? a.settlementUnitId ?? EMPTY_GUID,
        ),
    );
}

/** 同一日は物語の後（入金／出金）が上。 */
export function sameDayRank(kind: PartnerActivityLogKind): number {
  switch (kind) {
    case PartnerActivityLogKind.Receipt:
    case PartnerActivityLogKind.Disbursement:
      return 3;
    case PartnerActivityLogKind.Offset:
    case PartnerActivityLogKind.Carryover:
      return 2;
    case PartnerActivityLogKind.Receivable:
    case PartnerActivityLogKind.Payable:
      return 1;
    default:
      return 0;
  }
}

function buildSummary(store: AppDataStore, partner: Partner): PartnerActivitySummary {
  let receivableOpen = 0;
  let payableOpen = 0;
  let receivableTargetTotal = 0;
  let payableTargetTotal = 0;
  for (const unit of store.querySettlementUnitsForPartner(partner.id)) {
    const remain = Math.max(0, unit.targetAmount - unit.allocatedCashTotal);
    if (unit.kind === SettlementUnitKind.Receivable) {
      receivableOpen += remain;
      receivableTargetTotal += unit.targetAmount;
    } else {
      payableOpen += remain;
      if (!PurchaseWeightService.isPayableWeightUnconfirmed(store, unit)) payableTargetTotal += unit.targetAmount;
    }
  }

  const purchases = store.queryPurchasesForPartner(partner.id);
  const sales = store.querySalesForPartner(partner.id);
  const unassignedSales = sales.filter((s) => s.settlementUnitId === null);
  const unassignedPurchases = purchases.filter((p) => p.settlementUnitId === null);

  return createPartnerActivitySummary({
    partnerId: partner.id,
    partnerName: partner.name,
    isSupplier: partner.isSupplier,
    isCustomer: partner.isCustomer,
    receivableOpen,
    payableOpen,
    unassignedReceivableTaxExcluded: sumBy(unassignedSales, (s) => s.taxExcludedTotal),
    unassignedReceivableTaxIncluded: sumBy(unassignedSales, (s) => s.taxIncludedTotal),
    unassignedPayableTaxExcluded: sumBy(unassignedPurchases, (p) => p.taxExcludedTotal),
    unassignedPayableTaxIncluded: sumBy(unassignedPurchases, (p) => p.taxIncludedTotal),
    depositBalance: SettlementBalanceService.computePartnerBalance(
      store,
      partner.id,
      PartnerBalanceKind.UnallocatedReceipt,
    ),
    prepaidBalance: SettlementBalanceService.computePartnerBalance(
      store,
      partner.id,
      PartnerBalanceKind.UnallocatedDisbursement,
    ),
    purchaseCount: purchases.length,
    payableTargetTotal,
    salesCount: sales.length,
    receivableTargetTotal,
  });
}

function toEntryLog(store: AppDataStore, entry: SettlementEntry): PartnerActivityLogRow {
  const kind =
    entry.kind === SettlementEntryKind.Receipt
      ? PartnerActivityLogKind.Receipt
      : entry.kind === SettlementEntryKind.Disbursement
        ? PartnerActivityLogKind.Disbursement
        : entry.kind === SettlementEntryKind.Offset
          ? PartnerActivityLogKind.Offset
          : PartnerActivityLogKind.Carryover;
  const title =
    entry.kind === SettlementEntryKind.Receipt
      ? entry.amount < 0
        ? "返金"
        : "入金"
      : entry.kind === SettlementEntryKind.Disbursement
        ? entry.amount < 0
          ? "返還"
          : "出金"
        : entry.kind === SettlementEntryKind.Offset
          ? "相殺"
          : "繰越";
  const claims = store.queryAllocationsForEntry(entry.id);
  const allocated = claims.find((a) => !a.isCancelled) ?? claims[0] ?? null;
  const unitId =
    allocated?.receivableUnitId ?? allocated?.payableUnitId ?? entry.receivableUnitId ?? entry.payableUnitId;
  const unit = unitId !== null && unitId !== undefined ? store.findSettlementUnit(unitId) : null;
  const unitKind =
    allocated?.receivableUnitId != null || entry.receivableUnitId !== null
      ? SettlementUnitKind.Receivable
      : allocated?.payableUnitId != null || entry.payableUnitId !== null
        ? SettlementUnitKind.Payable
        : null;
  return createPartnerActivityLogRow({
    kind,
    date: entry.entryDate,
    number: unit?.unitNumber ?? "",
    title: entry.isCancelled ? `${title}（取消済）` : title,
    amount: entry.amount,
    amountText: formatYen(entry.amount),
    memo: entry.memo,
    settlementUnitId: unitId ?? null,
    unitKind,
    settlementEntryId: entry.id,
    canEditCash:
      (entry.kind === SettlementEntryKind.Receipt || entry.kind === SettlementEntryKind.Disbursement) &&
      !entry.isCancelled,
    isCancelled: entry.isCancelled,
    createdAt: entry.createdAt,
  });
}

function formatPurchaseLogAmount(store: AppDataStore, purchase: PurchaseDocument): string {
  if (
    PurchaseWeightService.isDocumentWeightUnconfirmed(store, purchase) &&
    purchase.taxExcludedTotal === 0 &&
    purchase.taxIncludedTotal === 0
  )
    return "未確定";
  return DocumentTotalsDisplay.format(purchase.taxExcludedTotal, purchase.taxIncludedTotal);
}

const formatYen = (amount: number): string => `${formatN0(Decimal.fromInt(amount))} 円`;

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
  issueLinesOnlyFor: string | null,
): DocumentLineDetailDisplay.DocumentLineDetailPart[] {
  const lines =
    issueLinesOnlyFor !== null ? document.lines.filter((l) => l.sourcePartnerId === issueLinesOnlyFor) : document.lines;
  const customerName = store.findPartner(document.customerId)?.name ?? null;
  return lines.map((l) => {
    const spec = store.findSpec(l.specId);
    const item = spec === null ? null : store.findItem(spec.itemId);
    const unitName = item === null ? "" : (store.findUnit(item.unitId)?.name ?? "");
    const party =
      issueLinesOnlyFor !== null
        ? customerName
        : l.sourcePartnerId !== null
          ? (store.findPartner(l.sourcePartnerId)?.name ?? null)
          : null;
    return DocumentLineDetailDisplay.formatSalesLine(
      party,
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
