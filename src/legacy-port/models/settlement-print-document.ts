// 責務: 請求書／支払明細書の出力時点スナップショットの型（描画は app）。WinUI 版 SettlementPrintDocument ほか（FarmFlow.Domain/Models/SettlementPrintDocument.cs）
// 注: C# の `HasOffset` などの算出プロパティは同名の関数にした。`SealSizeMm` の既定は SealImageRules.DefaultSizeMm（DEFAULT_SIZE_MM）。
import { DEFAULT_DATE_ONLY } from "@/core/date-only";
import { isNullOrWhiteSpace } from "@/core/strings";
import { DEFAULT_SIZE_MM } from "../services/seal-image-rules";
import { Decimal } from "@/core/decimal";
import {
  CashProgressStatus,
  DeliveryStatus,
  ReconciliationStatus,
  SettlementUnitKind,
  UnitPriceTaxMode,
} from "../enums/domain-enums";
import type { DateOnly } from "@/core/primitives";

export const SettlementPrintLineKind = {
  Line: 0,
  Merge: 1,
  Nested: 2,
  Adjustment: 3,
} as const;
export type SettlementPrintLineKind = (typeof SettlementPrintLineKind)[keyof typeof SettlementPrintLineKind];

export type SettlementPrintCompany = {
  organizationName: string;
  postalCode: string | null;
  address: string | null;
  phone: string | null;
  representativeName: string | null;
  invoiceRegistrationNumber: string | null;
  bankName: string | null;
  bankBranchName: string | null;
  bankAccountType: string | null;
  bankAccountNumber: string | null;
  bankAccountHolder: string | null;
  /** 印鑑画像の Storage 上のパス。未登録なら null。 */
  sealImagePath: string | null;
  /** 印鑑の印字サイズ（正方形の一辺, mm）。 */
  sealSizeMm: number;
  /** 組織ロゴ画像の Storage 上のパス。未登録なら null。 */
  logoImagePath: string | null;
};

export function createSettlementPrintCompany(init: Partial<SettlementPrintCompany> = {}): SettlementPrintCompany {
  return {
    organizationName: "",
    postalCode: null,
    address: null,
    phone: null,
    representativeName: null,
    invoiceRegistrationNumber: null,
    bankName: null,
    bankBranchName: null,
    bankAccountType: null,
    bankAccountNumber: null,
    bankAccountHolder: null,
    sealImagePath: null,
    sealSizeMm: DEFAULT_SIZE_MM,
    logoImagePath: null,
    ...init,
  };
}

const hasText = (s: string | null) => !isNullOrWhiteSpace(s);

export const settlementPrintCompanyHasSeal = (c: SettlementPrintCompany) => hasText(c.sealImagePath);
export const settlementPrintCompanyHasLogo = (c: SettlementPrintCompany) => hasText(c.logoImagePath);
export const settlementPrintCompanyHasBank = (c: SettlementPrintCompany) =>
  hasText(c.bankName) ||
  hasText(c.bankBranchName) ||
  hasText(c.bankAccountType) ||
  hasText(c.bankAccountNumber) ||
  hasText(c.bankAccountHolder);

export type SettlementPrintTaxBucket = {
  nameSnapshot: string;
  ratePercent: Decimal;
  taxExcluded: number;
  taxAmount: number;
  /** 表示用税込（整数）。税率バケットの清算寄与。 */
  taxIncluded: number;
};

export function createSettlementPrintTaxBucket(init: Partial<SettlementPrintTaxBucket> = {}): SettlementPrintTaxBucket {
  return { nameSnapshot: "", ratePercent: Decimal.ZERO, taxExcluded: 0, taxAmount: 0, taxIncluded: 0, ...init };
}

export type SettlementPrintDocumentRow = {
  documentNumber: string;
  date: DateOnly;
  amountExcludingTax: number;
  amountUnconfirmed: boolean;
  /** 取引ヘッダの公開メモ。内部メモは載せない。 */
  memo: string | null;
};

export function createSettlementPrintDocumentRow(
  init: Partial<SettlementPrintDocumentRow> = {},
): SettlementPrintDocumentRow {
  return {
    documentNumber: "",
    date: DEFAULT_DATE_ONLY,
    amountExcludingTax: 0,
    amountUnconfirmed: false,
    memo: null,
    ...init,
  };
}

export type SettlementPrintAuxiliary = {
  name: string;
  quantity: Decimal;
  unitName: string;
};

export function createSettlementPrintAuxiliary(init: Partial<SettlementPrintAuxiliary> = {}): SettlementPrintAuxiliary {
  return { name: "", quantity: Decimal.ZERO, unitName: "", ...init };
}

export type SettlementPrintLine = {
  kind: SettlementPrintLineKind;
  documentNumber: string | null;
  date: DateOnly | null;
  /** 仕入ヘッダの納品日。請求書・未入力は null。 */
  deliveryDate: DateOnly | null;
  name: string;
  supplierName: string | null;
  signLabel: string | null;
  quantity: Decimal;
  unitName: string;
  unitPrice: Decimal;
  unitPriceTaxMode: UnitPriceTaxMode;
  amountExcludingTax: number;
  contribution: number;
  taxRatePercent: Decimal | null;
  taxCategoryName: string;
  taxAmount: number;
  memo: string | null;
  auxiliaries: readonly SettlementPrintAuxiliary[];
  amountUnconfirmed: boolean;
};

export function createSettlementPrintLine(init: Partial<SettlementPrintLine> = {}): SettlementPrintLine {
  return {
    kind: SettlementPrintLineKind.Line,
    documentNumber: null,
    date: null,
    deliveryDate: null,
    name: "",
    supplierName: null,
    signLabel: null,
    quantity: Decimal.ZERO,
    unitName: "",
    unitPrice: Decimal.ZERO,
    unitPriceTaxMode: UnitPriceTaxMode.Exclusive,
    amountExcludingTax: 0,
    contribution: 0,
    taxRatePercent: null,
    taxCategoryName: "",
    taxAmount: 0,
    memo: null,
    auxiliaries: [],
    amountUnconfirmed: false,
    ...init,
  };
}

export type SettlementPrintDocument = {
  kind: SettlementUnitKind;
  title: string;
  unitNumber: string;
  name: string;
  issueDate: DateOnly;
  /** 振込期日。請求のみ。 */
  transferDueDate: DateOnly | null;
  outputDate: DateOnly;
  memo: string | null;
  revisionNumber: number;

  partnerName: string;
  partnerPostalCode: string | null;
  partnerAddress: string | null;
  partnerPhone: string | null;
  /** 支払明細書のみ。支払先の適格請求書登録番号（適用開始日以降）。 */
  partnerInvoiceRegistrationNumber: string | null;

  company: SettlementPrintCompany;

  documentsTotalExcludingTax: number;
  adjustmentsTotalExcludingTax: number;
  taxTotal: number;
  clearingAmount: number;
  offsetAmount: number;
  carryoverAmount: number;
  previousSettlementAmount: number;
  previousCashAmount: number;
  targetAmount: number;
  allocatedCashTotal: number;
  receiptCarryoverAppliedAmount: number;
  disbursementCarryoverAppliedAmount: number;
  difference: number;

  deliveryStatus: DeliveryStatus;
  cashProgress: CashProgressStatus;
  reconciliationStatus: ReconciliationStatus;

  taxBuckets: readonly SettlementPrintTaxBucket[];
  documents: readonly SettlementPrintDocumentRow[];
  lines: readonly SettlementPrintLine[];
  adjustmentLines: readonly SettlementPrintLine[];
  offsetCounterpartUnitNumbers: readonly string[];

  includeSupplierColumn: boolean;
  /** 支払明細書で、所属仕入に納品日が1件でもあるとき真。 */
  includeDeliveryDateColumn: boolean;
  includeBank: boolean;
  hasUnconfirmedWeight: boolean;
};

export function createSettlementPrintDocument(init: Partial<SettlementPrintDocument> = {}): SettlementPrintDocument {
  return {
    kind: SettlementUnitKind.Receivable,
    title: "",
    unitNumber: "",
    name: "",
    issueDate: DEFAULT_DATE_ONLY,
    transferDueDate: null,
    outputDate: DEFAULT_DATE_ONLY,
    memo: null,
    revisionNumber: 0,
    partnerName: "",
    partnerPostalCode: null,
    partnerAddress: null,
    partnerPhone: null,
    partnerInvoiceRegistrationNumber: null,
    company: createSettlementPrintCompany(),
    documentsTotalExcludingTax: 0,
    adjustmentsTotalExcludingTax: 0,
    taxTotal: 0,
    clearingAmount: 0,
    offsetAmount: 0,
    carryoverAmount: 0,
    previousSettlementAmount: 0,
    previousCashAmount: 0,
    targetAmount: 0,
    allocatedCashTotal: 0,
    receiptCarryoverAppliedAmount: 0,
    disbursementCarryoverAppliedAmount: 0,
    difference: 0,
    deliveryStatus: DeliveryStatus.Undelivered,
    cashProgress: CashProgressStatus.Unpaid,
    reconciliationStatus: ReconciliationStatus.Normal,
    taxBuckets: [],
    documents: [],
    lines: [],
    adjustmentLines: [],
    offsetCounterpartUnitNumbers: [],
    includeSupplierColumn: false,
    includeDeliveryDateColumn: false,
    includeBank: false,
    hasUnconfirmedWeight: false,
    ...init,
  };
}

export const settlementPrintDocumentHasOffset = (d: SettlementPrintDocument) => d.offsetAmount !== 0;
export const settlementPrintDocumentHasCarryover = (d: SettlementPrintDocument) => d.carryoverAmount !== 0;
export const settlementPrintDocumentHasOffsetOrCarryover = (d: SettlementPrintDocument) =>
  settlementPrintDocumentHasOffset(d) || settlementPrintDocumentHasCarryover(d);
export const settlementPrintDocumentHasCarryforwardAdjustment = (d: SettlementPrintDocument) =>
  d.receiptCarryoverAppliedAmount !== 0 || d.disbursementCarryoverAppliedAmount !== 0;
