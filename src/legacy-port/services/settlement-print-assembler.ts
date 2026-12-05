// 責務: 請求書／支払明細書の印刷用 DTO を出力時点で組み立てる（SPEC-007）。WinUI 版 SettlementPrintAssembler（FarmFlow.Domain/Services/SettlementPrintAssembler.cs）
// 注: Build は build。DateTime.Today は store.today。`internal` の ResolveSealForPrint は export した（テストから呼べるように）。
import type { AppDataStore } from "../abstractions/app-data-store";
import { DEFAULT_DATE_ONLY } from "@/core/date-only";
import { Decimal } from "@/core/decimal";
import type {
  LineAuxiliaryQuantity,
  PurchaseDocument,
  PurchaseLine,
  SalesDocument,
  SalesLine,
} from "../entities/documents";
import { taxIncludedContribution } from "../entities/inventory-and-settlements";
import type {
  SettlementPrintLineSpec,
  SettlementPrintMergeGroup,
  SettlementUnit,
  SettlementUnitTaxBucket,
} from "../entities/inventory-and-settlements";
import type { CompanyProfile } from "../entities/masters";
import {
  PurchaseKind,
  SettlementEntryKind,
  SettlementSealChoice,
  SettlementUnitKind,
  SettlementUnitLineSign,
  UnitPriceTaxMode,
} from "../enums/domain-enums";
import * as ItemSpecDisplay from "../formatting/item-spec-display";
import {
  createSettlementPrintAuxiliary,
  createSettlementPrintCompany,
  createSettlementPrintDocument,
  createSettlementPrintDocumentRow,
  createSettlementPrintLine,
  createSettlementPrintTaxBucket,
  SettlementPrintLineKind,
} from "../models/settlement-print-document";
import type {
  SettlementPrintAuxiliary,
  SettlementPrintCompany,
  SettlementPrintDocument,
  SettlementPrintDocumentRow,
  SettlementPrintLine,
} from "../models/settlement-print-document";
import type { DateOnly } from "@/core/primitives";
import { isNullOrWhiteSpace } from "@/core/strings";
import { EMPTY_GUID } from "../system-partners";
import { resolveTaxRatePercent } from "./money-rounding";
import * as PurchaseWeightService from "./purchase-weight-service";
import * as SealImageRules from "./seal-image-rules";
import * as SettlementBalanceService from "./settlement-balance-service";
import * as SettlementPrintMergeService from "./settlement-print-merge-service";
import * as SettlementTaxService from "./settlement-tax-service";

/** C# の private sealed class SourceLine */
type SourceLine = {
  documentId: string;
  lineId: string;
  documentNumber: string;
  date: DateOnly;
  deliveryDate: DateOnly | null;
  itemName: string;
  specName: string;
  usesSpecs: boolean;
  defaultShowSpec: boolean;
  sourcePartnerId: string | null;
  supplierName: string | null;
  quantity: Decimal;
  unitName: string;
  unitPrice: Decimal;
  unitPriceTaxMode: UnitPriceTaxMode;
  amount: number;
  taxCategoryName: string;
  taxRatePercent: Decimal;
  memo: string | null;
  auxiliaries: readonly SettlementPrintAuxiliary[];
  amountUnconfirmed: boolean;
};

type TaxSnapshot = {
  documentsTotalExcludingTax: number;
  adjustmentsTotalExcludingTax: number;
  taxTotal: number;
  clearingAmount: number;
  taxBuckets: readonly SettlementUnitTaxBucket[];
};

const ordinal = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const sumDecimal = (xs: readonly Decimal[]): Decimal => xs.reduce((s, x) => s.add(x), Decimal.ZERO);
const MAX_DATE_ONLY: DateOnly = "9999-12-31";

export function build(store: AppDataStore, unit: SettlementUnit, outputDate: DateOnly): SettlementPrintDocument {
  const isReceivable = unit.kind === SettlementUnitKind.Receivable;
  const partner = store.findPartner(unit.partnerId);
  const snapshot = resolveTaxSnapshot(store, unit);
  const offset = SettlementBalanceService.computeOffsetTotal(store, unit);
  const carryover = SettlementBalanceService.computeCarryoverAccepted(store, unit);
  const cash = SettlementBalanceService.computeAllocatedCashTotal(store, unit);
  const target = snapshot.clearingAmount - offset + carryover;
  const difference = target - cash;
  const [previousSettlement, previousCash] = computeCarryoverSourceSnapshot(store, unit);
  const {
    receiptCarryoverAppliedAmount: receiptCarryoverApplied,
    disbursementCarryoverAppliedAmount: disbursementCarryoverApplied,
  } = SettlementBalanceService.computeCashCarryoverApplied(store, unit);
  const sources = collectSourceLines(store, unit);
  const merges = SettlementPrintMergeService.prune(unit.printMerges, unit.documentIds, store.newId);
  const lineSpecs = SettlementPrintMergeService.pruneLineSpecs(unit.printLineSpecs, unit.documentIds, merges);
  const lines = buildPrintLines(store, unit, sources, merges, lineSpecs);
  const adjustmentLines = buildAdjustmentLines(store, unit);
  const partnerInvoiceAsOf = resolvePartnerInvoiceAsOf(unit, lines, unit.issueDate);

  return createSettlementPrintDocument({
    kind: unit.kind,
    title: isReceivable ? "請求書" : "支払明細書",
    unitNumber: unit.unitNumber,
    name: unit.name,
    issueDate: unit.issueDate,
    transferDueDate: isReceivable ? unit.transferDueDate : null,
    outputDate,
    memo: unit.memo,
    revisionNumber: unit.revisionNumber,
    partnerName: partner?.name ?? "",
    partnerPostalCode: partner?.postalCode ?? null,
    partnerAddress: partner?.address ?? null,
    partnerPhone: partner?.phone ?? null,
    partnerInvoiceRegistrationNumber: isReceivable
      ? null
      : effectiveInvoiceNumber(
          partner?.hasInvoiceRegistration === true,
          partner?.invoiceRegistrationNumber ?? null,
          partner?.invoiceEffectiveFrom ?? null,
          partnerInvoiceAsOf,
        ),
    company: mapCompany(store.company, unit.kind, unit.issueDate, unit.sealChoice),
    documentsTotalExcludingTax: snapshot.documentsTotalExcludingTax,
    adjustmentsTotalExcludingTax: snapshot.adjustmentsTotalExcludingTax,
    taxTotal: snapshot.taxTotal,
    clearingAmount: snapshot.clearingAmount,
    offsetAmount: offset,
    carryoverAmount: carryover,
    previousSettlementAmount: previousSettlement,
    previousCashAmount: previousCash,
    targetAmount: target,
    allocatedCashTotal: cash,
    receiptCarryoverAppliedAmount: receiptCarryoverApplied,
    disbursementCarryoverAppliedAmount: disbursementCarryoverApplied,
    difference,
    deliveryStatus: unit.deliveryStatus,
    cashProgress: SettlementBalanceService.deriveCashProgress(
      target,
      cash,
      unit.hasBeenFullySettled,
      PurchaseWeightService.isPayableWeightUnconfirmed(store, unit),
    ),
    reconciliationStatus: SettlementBalanceService.deriveReconciliation(difference, unit.hasBeenFullySettled),
    // OrderByDescending(RatePercent).ThenBy(NameSnapshot, Ordinal)
    taxBuckets: [...snapshot.taxBuckets]
      .sort((a, b) => b.ratePercent.compare(a.ratePercent) || ordinal(a.nameSnapshot, b.nameSnapshot))
      .map((b) =>
        createSettlementPrintTaxBucket({
          nameSnapshot: b.nameSnapshot,
          ratePercent: b.ratePercent,
          taxExcluded: b.taxExcluded,
          taxAmount: b.taxAmount,
          taxIncluded: b.taxIncluded,
        }),
      ),
    documents: collectDocuments(store, unit),
    lines,
    adjustmentLines,
    offsetCounterpartUnitNumbers: collectOffsetCounterpartUnitNumbers(store, unit),
    includeSupplierColumn: isReceivable,
    includeDeliveryDateColumn: !isReceivable && sources.some((s) => s.deliveryDate !== null),
    includeBank: isReceivable,
    hasUnconfirmedWeight: PurchaseWeightService.isPayableWeightUnconfirmed(store, unit),
  });
}

/** 税額は unit Snapshot を正本。TaxBuckets が空の旧データのみ ComputeClearing にフォールバック。 */
function resolveTaxSnapshot(store: AppDataStore, unit: SettlementUnit): TaxSnapshot {
  if (unit.taxBuckets.length > 0) {
    return {
      documentsTotalExcludingTax: unit.documentsTotalExcludingTax,
      adjustmentsTotalExcludingTax: unit.adjustmentsTotalExcludingTax,
      taxTotal: unit.taxTotal,
      clearingAmount: unit.clearingAmount,
      taxBuckets: unit.taxBuckets,
    };
  }

  const clearing = SettlementTaxService.computeClearing(store, unit);
  return {
    documentsTotalExcludingTax: clearing.documentsTaxExcluded,
    adjustmentsTotalExcludingTax: clearing.adjustmentsTaxExcluded,
    taxTotal: clearing.taxAmountTotal,
    clearingAmount: clearing.clearingAmount,
    taxBuckets: clearing.buckets.map((b) => ({ ...b })),
  };
}

function resolvePartnerInvoiceAsOf(
  unit: SettlementUnit,
  lines: readonly SettlementPrintLine[],
  fallback: DateOnly,
): DateOnly {
  if (unit.kind !== SettlementUnitKind.Payable) return fallback;

  // Where(Date is DateOnly).Select.DefaultIfEmpty(fallback).Max()
  return (
    lines.reduce<DateOnly | null>(
      (max, l) => (l.date !== null && (max === null || l.date > max) ? l.date : max),
      null,
    ) ?? fallback
  );
}

const collectOffsetCounterpartUnitNumbers = (store: AppDataStore, unit: SettlementUnit): string[] =>
  [
    ...new Set(
      SettlementBalanceService.findOffsetCounterparts(store, unit)
        .map((x) => (x.unitNumber ?? "").trim())
        .filter((x) => !isNullOrWhiteSpace(x)),
    ),
  ].sort(ordinal);

function computeCarryoverSourceSnapshot(store: AppDataStore, unit: SettlementUnit): [number, number] {
  const entries = store
    .querySettlementsForUnit(unit.id)
    .filter((e) => !e.isCancelled)
    .filter((e) => e.kind === SettlementEntryKind.Carryover)
    .filter((e) => e.carryoverToUnitId === unit.id);

  if (entries.length === 0) return [0, 0];

  const sourceUnitIds = [
    ...new Set(entries.map((e) => e.carryoverFromUnitId).filter((id): id is string => id !== null)),
  ];

  let previousSettlement = 0;
  let previousCash = 0;
  for (const sourceId of sourceUnitIds) {
    const source = store.findSettlementUnit(sourceId);
    if (source === null) continue;
    previousSettlement += SettlementBalanceService.computeTargetAmount(store, source);
    previousCash += SettlementBalanceService.computeAllocatedCashTotal(store, source);
  }

  return [previousSettlement, previousCash];
}

function mapCompany(
  company: CompanyProfile,
  kind: SettlementUnitKind,
  asOf: DateOnly,
  sealChoice: SettlementSealChoice,
): SettlementPrintCompany {
  const showInvoice =
    effectiveInvoiceNumber(
      company.hasInvoiceRegistration,
      company.invoiceRegistrationNumber,
      company.invoiceEffectiveFrom,
      asOf,
    ) !== null;
  const includeBank = kind === SettlementUnitKind.Receivable;
  const seal = resolveSealForPrint(company, sealChoice);
  return createSettlementPrintCompany({
    organizationName: company.organizationName,
    postalCode: company.postalCode,
    address: company.address,
    phone: company.phone,
    representativeName: company.representativeName,
    invoiceRegistrationNumber: showInvoice ? company.invoiceRegistrationNumber : null,
    bankName: includeBank ? company.bankName : null,
    bankBranchName: includeBank ? company.bankBranchName : null,
    bankAccountType: includeBank ? company.bankAccountType : null,
    bankAccountNumber: includeBank ? company.bankAccountNumber : null,
    bankAccountHolder: includeBank ? company.bankAccountHolder : null,
    sealImagePath: seal.path,
    sealSizeMm: seal.sizeMm,
    logoImagePath: company.logoImagePath,
  });
}

export function resolveSealForPrint(
  company: CompanyProfile,
  sealChoice: SettlementSealChoice,
): { path: string | null; sizeMm: number } {
  if (sealChoice === SettlementSealChoice.Round && !isNullOrWhiteSpace(company.sealImagePath)) {
    return { path: company.sealImagePath, sizeMm: SealImageRules.normalizeSizeMm(company.sealSizeMm) };
  }
  if (sealChoice === SettlementSealChoice.Square && !isNullOrWhiteSpace(company.squareSealImagePath)) {
    return { path: company.squareSealImagePath, sizeMm: SealImageRules.normalizeSizeMm(company.squareSealSizeMm) };
  }
  return { path: null, sizeMm: SealImageRules.DEFAULT_SIZE_MM };
}

function effectiveInvoiceNumber(
  registered: boolean,
  number: string | null,
  from: DateOnly | null,
  asOf: DateOnly,
): string | null {
  if (!registered || isNullOrWhiteSpace(number)) return null;
  if (from !== null && from > asOf) return null;
  return number;
}

function collectDocuments(store: AppDataStore, unit: SettlementUnit): SettlementPrintDocumentRow[] {
  const rows: SettlementPrintDocumentRow[] = [];
  for (const id of unit.documentIds) {
    if (unit.kind === SettlementUnitKind.Receivable) {
      const sales = store.findSales(id);
      if (sales === null) continue;
      rows.push(
        createSettlementPrintDocumentRow({
          documentNumber: sales.documentNumber,
          date: sales.salesDate,
          amountExcludingTax: sales.taxExcludedTotal,
          memo: sales.memo,
        }),
      );
      continue;
    }

    const purchase = store.findPurchase(id);
    if (purchase === null || purchase.kind !== PurchaseKind.Purchase) continue;
    const unconfirmed =
      PurchaseWeightService.isDocumentWeightUnconfirmed(store, purchase) && purchase.taxExcludedTotal === 0;
    rows.push(
      createSettlementPrintDocumentRow({
        documentNumber: purchase.documentNumber,
        date: purchase.purchaseDate,
        amountExcludingTax: purchase.taxExcludedTotal,
        amountUnconfirmed: unconfirmed,
        memo: purchase.memo,
      }),
    );
  }

  return rows;
}

function buildPrintLines(
  store: AppDataStore,
  unit: SettlementUnit,
  sources: readonly SourceLine[],
  merges: readonly SettlementPrintMergeGroup[],
  lineSpecs: readonly SettlementPrintLineSpec[],
): SettlementPrintLine[] {
  const result: SettlementPrintLine[] = [];
  const firstIndex = new Map<string, number>();
  for (const group of merges) {
    let min = Number.MAX_SAFE_INTEGER;
    for (let i = 0; i < sources.length; i++) {
      if (!SettlementPrintMergeService.containsLine(group, sources[i].documentId, sources[i].lineId)) continue;
      min = Math.min(min, i);
    }

    if (min !== Number.MAX_SAFE_INTEGER) firstIndex.set(group.id, min);
  }

  const skip = new Set<string>();
  for (const group of merges) {
    const start = firstIndex.get(group.id);
    if (start === undefined) continue;
    for (let i = 0; i < sources.length; i++) {
      if (i === start) continue;
      if (SettlementPrintMergeService.containsLine(group, sources[i].documentId, sources[i].lineId))
        skip.add(`${sources[i].documentId}|${sources[i].lineId}`);
    }
  }

  for (const source of sources) {
    if (skip.has(`${source.documentId}|${source.lineId}`)) continue;
    const group = merges.find((g) => SettlementPrintMergeService.containsLine(g, source.documentId, source.lineId));
    if (group === undefined) {
      const showSpec = SettlementPrintMergeService.showsSpec(
        lineSpecs,
        source.documentId,
        source.lineId,
        source.defaultShowSpec,
      );
      result.push(toLine(unit, source, SettlementPrintLineKind.Line, showSpec));
      continue;
    }

    const members = group.members
      .map((m) => sources.find((l) => l.documentId === m.documentId && l.lineId === m.lineId))
      .filter((l): l is SourceLine => l !== undefined);
    result.push(toMergeLine(store, unit, group, members));
  }

  // OrderBy(Date ?? MaxValue).ThenBy(DocumentNumber ?? "", Ordinal).ThenBy(index)
  return result
    .map((line, index) => ({ line, index }))
    .sort(
      (x, y) =>
        ordinal(x.line.date ?? MAX_DATE_ONLY, y.line.date ?? MAX_DATE_ONLY) ||
        ordinal(x.line.documentNumber ?? "", y.line.documentNumber ?? "") ||
        x.index - y.index,
    )
    .map((x) => x.line);
}

function toMergeLine(
  store: AppDataStore,
  unit: SettlementUnit,
  group: SettlementPrintMergeGroup,
  members: readonly SourceLine[],
): SettlementPrintLine {
  const qty = sumDecimal(members.map((m) => m.quantity));
  const amount = members.reduce((s, m) => s + m.amount, 0);
  const displayItem = group.displayItemId !== null ? store.findItem(group.displayItemId) : null;
  const itemName = displayItem?.name ?? members.map((m) => m.itemName).find((n) => !isNullOrWhiteSpace(n)) ?? null;
  const name = SettlementPrintMergeService.mergedItemText(
    itemName,
    members.map((m) => m.specName),
    group.showSpec,
  );
  const supplier =
    unit.kind === SettlementUnitKind.Receivable
      ? resolvePartnerName(store, group.displayPartnerId ?? members[0]?.sourcePartnerId ?? null)
      : null;
  const units = [...new Set(members.map((m) => m.unitName).filter((u) => !isNullOrWhiteSpace(u)))];
  // C# の Distinct は最初の値を残す（同じ値で桁数が違うときも）
  const rates = new Map<string, Decimal>();
  for (const m of members) {
    const key = m.taxRatePercent.toKey();
    if (!rates.has(key)) rates.set(key, m.taxRatePercent);
  }
  const taxNames = [...new Set(members.map((m) => m.taxCategoryName))];
  return createSettlementPrintLine({
    kind: SettlementPrintLineKind.Merge,
    documentNumber: null,
    date: group.displayDate ?? SettlementPrintMergeService.newestDate(members.map((m) => m.date)),
    deliveryDate: resolveDeliveryDate(members),
    name,
    supplierName: supplier,
    quantity: qty,
    unitName: units.length === 1 ? units[0] : "",
    unitPrice: Decimal.fromInt(SettlementPrintMergeService.unitPriceFromTotals(qty, amount)),
    amountExcludingTax: amount,
    contribution: amount,
    unitPriceTaxMode: members[0].unitPriceTaxMode,
    taxRatePercent: rates.size === 1 ? [...rates.values()][0] : null,
    taxCategoryName: taxNames.length === 1 ? taxNames[0] : "",
    memo: group.memo,
    amountUnconfirmed: members.some((m) => m.amountUnconfirmed),
  });
}

function toLine(
  unit: SettlementUnit,
  source: SourceLine,
  kind: SettlementPrintLineKind,
  showSpec: boolean,
): SettlementPrintLine {
  const name = ItemSpecDisplay.format(source.itemName, source.specName, showSpec && source.usesSpecs);
  return createSettlementPrintLine({
    kind,
    documentNumber: source.documentNumber,
    date: source.date,
    deliveryDate: source.deliveryDate,
    name,
    supplierName: unit.kind === SettlementUnitKind.Receivable ? source.supplierName : null,
    quantity: source.quantity,
    unitName: source.unitName,
    unitPrice: source.unitPrice,
    amountExcludingTax: source.amount,
    contribution: source.amount,
    unitPriceTaxMode: source.unitPriceTaxMode,
    taxRatePercent: source.taxRatePercent,
    taxCategoryName: source.taxCategoryName,
    memo: source.memo,
    auxiliaries: source.auxiliaries,
    amountUnconfirmed: source.amountUnconfirmed,
  });
}

function buildAdjustmentLines(store: AppDataStore, unit: SettlementUnit): SettlementPrintLine[] {
  const asOf = unit.issueDate === DEFAULT_DATE_ONLY ? store.today : unit.issueDate;
  return unit.lines.map((line) => {
    const rate = resolveTaxRatePercent(line.taxCategoryId, asOf, store.taxCategories, store.taxRates);
    const taxName = store.findTaxCategory(line.taxCategoryId)?.name ?? "";
    return createSettlementPrintLine({
      kind: SettlementPrintLineKind.Adjustment,
      name: line.name,
      signLabel: line.sign === SettlementUnitLineSign.Add ? "加算" : "減算",
      quantity: line.quantity,
      unitName: line.unitName,
      unitPrice: line.unitPrice,
      amountExcludingTax: line.amountExcludingTax,
      contribution: taxIncludedContribution(line),
      unitPriceTaxMode: line.unitPriceTaxMode,
      taxRatePercent: rate,
      taxCategoryName: taxName,
      memo: line.memo,
    });
  });
}

function collectSourceLines(store: AppDataStore, unit: SettlementUnit): SourceLine[] {
  const result: SourceLine[] = [];
  for (const id of unit.documentIds) {
    if (unit.kind === SettlementUnitKind.Receivable) {
      const sales = store.findSales(id);
      if (sales === null) continue;
      for (const line of sales.lines) result.push(fromSalesLine(store, sales, line));
      continue;
    }

    const purchase = store.findPurchase(id);
    if (purchase === null || purchase.kind !== PurchaseKind.Purchase) continue;
    for (const line of purchase.lines) result.push(fromPurchaseLine(store, purchase, line));
  }

  return result;
}

function fromSalesLine(store: AppDataStore, sales: SalesDocument, line: SalesLine): SourceLine {
  const spec = store.findSpec(line.specId);
  const item = spec === null ? null : store.findItem(spec.itemId);
  const category = item === null ? null : store.findItemCategory(item.categoryId);
  const unitName = store.findUnit(item?.unitId ?? EMPTY_GUID)?.name ?? "";
  const tax = store.findTaxCategory(line.taxCategoryId);
  return {
    documentId: sales.id,
    lineId: line.id,
    documentNumber: sales.documentNumber,
    date: sales.salesDate,
    deliveryDate: null,
    itemName: item?.name ?? "",
    specName: spec?.name ?? "",
    usesSpecs: category?.usesSpecs !== false,
    defaultShowSpec: SettlementPrintMergeService.defaultShowSpec(category),
    sourcePartnerId: line.sourcePartnerId,
    supplierName: resolvePartnerName(store, line.sourcePartnerId),
    quantity: line.quantity,
    unitName,
    unitPrice: line.unitPrice.add(line.applySurcharge ? Decimal.fromInt(line.surchargeUnitPrice) : Decimal.ZERO),
    amount: line.lineAmount,
    unitPriceTaxMode: line.unitPriceTaxMode,
    taxCategoryName: tax?.name ?? "",
    taxRatePercent: resolveTaxRatePercent(line.taxCategoryId, sales.salesDate, store.taxCategories, store.taxRates),
    memo: line.memo,
    auxiliaries: mapAuxiliaries(line.auxiliaries),
    amountUnconfirmed: false,
  };
}

function fromPurchaseLine(store: AppDataStore, purchase: PurchaseDocument, line: PurchaseLine): SourceLine {
  const spec = store.findSpec(line.specId);
  const item = spec === null ? null : store.findItem(spec.itemId);
  const category = item === null ? null : store.findItemCategory(item.categoryId);
  const unitName = store.findUnit(item?.unitId ?? EMPTY_GUID)?.name ?? "";
  const tax = store.findTaxCategory(line.taxCategoryId);
  const unconfirmed = PurchaseWeightService.isLineWeightUnconfirmedInStore(store, line);
  const quantity = unconfirmed
    ? line.inboundQuantity.sign() > 0
      ? line.inboundQuantity
      : (line.grossQuantity ?? Decimal.ZERO)
    : line.quantity;
  const sourcePartnerId = line.partnerId === EMPTY_GUID ? null : line.partnerId;
  return {
    documentId: purchase.id,
    lineId: line.id,
    documentNumber: purchase.documentNumber,
    date: purchase.purchaseDate,
    deliveryDate: purchase.deliveryDate,
    itemName: item?.name ?? "",
    specName: spec?.name ?? "",
    usesSpecs: category?.usesSpecs !== false,
    defaultShowSpec: SettlementPrintMergeService.defaultShowSpec(category),
    sourcePartnerId,
    supplierName: resolvePartnerName(store, sourcePartnerId),
    quantity,
    unitName,
    unitPrice: line.unitPrice,
    amount: line.lineAmount,
    unitPriceTaxMode: line.unitPriceTaxMode,
    taxCategoryName: tax?.name ?? "",
    taxRatePercent: resolveTaxRatePercent(
      line.taxCategoryId,
      purchase.purchaseDate,
      store.taxCategories,
      store.taxRates,
    ),
    memo: line.memo,
    auxiliaries: mapAuxiliaries(line.auxiliaries),
    amountUnconfirmed: unconfirmed,
  };
}

const mapAuxiliaries = (auxiliaries: readonly LineAuxiliaryQuantity[]): SettlementPrintAuxiliary[] =>
  auxiliaries.map((a) =>
    createSettlementPrintAuxiliary({ name: a.nameSnapshot, quantity: a.quantity, unitName: a.unitNameSnapshot }),
  );

function resolvePartnerName(store: AppDataStore, partnerId: string | null): string | null {
  if (partnerId === null || partnerId === EMPTY_GUID) return null;
  const name = store.findPartner(partnerId)?.name;
  return isNullOrWhiteSpace(name) ? null : (name ?? null);
}

function resolveDeliveryDate(members: readonly SourceLine[]): DateOnly | null {
  let first: DateOnly | null = null;
  let seen = false;
  for (const member of members) {
    if (!seen) {
      first = member.deliveryDate;
      seen = true;
      continue;
    }

    if (first !== member.deliveryDate) return null;
  }

  return first;
}
