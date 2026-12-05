// 責務: 仕入・販売の伝票とその明細。WinUI 版 PurchaseDocument／PurchaseLine／SalesDocument／SalesLine／LineAuxiliaryQuantity（FarmFlow.Domain/Entities/Documents.cs）
// 注: C# の `DateOnly default` は "0001-01-01"（DEFAULT_DATE_ONLY）で表す。
import { DEFAULT_DATE_ONLY, defaultDateTime } from "@/core/date-only";
import { Decimal } from "@/core/decimal";
import {
  CashStatus,
  InclusionStatus,
  PurchaseKind,
  RoundingMethod,
  ShippingStatus,
  UnitPriceTaxMode,
} from "../enums/domain-enums";
import type { DateOnly } from "@/core/primitives";
import { EMPTY_GUID } from "../system-partners";

/** 明細上の付帯数量（名称・単位はスナップショット）。 */
export type LineAuxiliaryQuantity = {
  auxiliaryQuantityTypeId: string;
  nameSnapshot: string;
  unitNameSnapshot: string;
  quantity: Decimal;
};

export function createLineAuxiliaryQuantity(init: Partial<LineAuxiliaryQuantity> = {}): LineAuxiliaryQuantity {
  return {
    auxiliaryQuantityTypeId: EMPTY_GUID,
    nameSnapshot: "",
    unitNameSnapshot: "",
    quantity: Decimal.ZERO,
    ...init,
  };
}

export type PurchaseLine = {
  id: string;
  documentId: string;
  specId: string;
  partnerId: string;
  /** 総数量。重量清算 UI では総重量。標準方式では数量と同値。 */
  grossQuantity: Decimal | null;
  /** 入庫数量。在庫加算の正。重量清算 UI では入庫重量。 */
  inboundQuantity: Decimal;
  /** 確定数量。重量清算 UI では清算重量。未確定時は 0。 */
  quantity: Decimal;
  unitPrice: Decimal;
  /** 単価・lineAmount の税区分。既定は外税。 */
  unitPriceTaxMode: UnitPriceTaxMode;
  appliedUnitPriceId: string | null;
  lineAmount: number;
  taxCategoryId: string;
  /** 取引単位では計算しない（請求／支払締め）。互換のため残し、通常は 0。 */
  taxAmount: number;
  /** 旧税込行合計。取引では lineAmount と同値を入れる。 */
  lineTotal: number;
  memo: string | null;
  internalMemo: string | null;
  auxiliaries: LineAuxiliaryQuantity[];
};

export function createPurchaseLine(init: Partial<PurchaseLine> = {}): PurchaseLine {
  return {
    id: EMPTY_GUID,
    documentId: EMPTY_GUID,
    specId: EMPTY_GUID,
    partnerId: EMPTY_GUID,
    grossQuantity: null,
    inboundQuantity: Decimal.ZERO,
    quantity: Decimal.ZERO,
    unitPrice: Decimal.ZERO,
    unitPriceTaxMode: UnitPriceTaxMode.Exclusive,
    appliedUnitPriceId: null,
    lineAmount: 0,
    taxCategoryId: EMPTY_GUID,
    taxAmount: 0,
    lineTotal: 0,
    memo: null,
    internalMemo: null,
    auxiliaries: [],
    ...init,
  };
}

export type PurchaseDocument = {
  id: string;
  /** 仕入番号（P-年月-連番）／収穫番号（H-年月-連番）。 */
  documentNumber: string;
  /** 仕入区分（仕入／収穫）。 */
  kind: PurchaseKind;
  purchaseDate: DateOnly;
  deliveryDate: DateOnly | null;
  defaultPartnerId: string | null;
  memo: string | null;
  internalMemo: string | null;
  defaultTaxCategoryId: string;
  roundingMethod: RoundingMethod;
  invoiceRegistrationConfirmed: boolean;
  /** 外税明細の lineAmount 合計。内税明細は含めない。 */
  taxExcludedTotal: number;
  /** 取引単位では 0。税額は支払締め。 */
  taxAmount: number;
  /** 内税明細の lineAmount 合計。外税明細は含めない。 */
  taxIncludedTotal: number;
  payableCashStatus: CashStatus;
  /** 登録先の支払。未登録は null。 */
  settlementUnitId: string | null;
  /** リビジョン番号（保存のたび増加）。 */
  revisionNumber: number;
  /** 登録日時。在庫変化ログの第 2 ソートキー。 */
  createdAt: Date;
  lines: PurchaseLine[];
};

export function createPurchaseDocument(init: Partial<PurchaseDocument> = {}): PurchaseDocument {
  return {
    id: EMPTY_GUID,
    documentNumber: "",
    kind: PurchaseKind.Purchase,
    purchaseDate: DEFAULT_DATE_ONLY,
    deliveryDate: null,
    defaultPartnerId: null,
    memo: null,
    internalMemo: null,
    defaultTaxCategoryId: EMPTY_GUID,
    roundingMethod: RoundingMethod.Floor,
    invoiceRegistrationConfirmed: false,
    taxExcludedTotal: 0,
    taxAmount: 0,
    taxIncludedTotal: 0,
    payableCashStatus: CashStatus.Open,
    settlementUnitId: null,
    revisionNumber: 1,
    createdAt: defaultDateTime(),
    lines: [],
    ...init,
  };
}

export type SalesLine = {
  id: string;
  documentId: string;
  specId: string;
  sourcePartnerId: string | null;
  quantity: Decimal;
  unitPrice: Decimal;
  /** 単価・lineAmount の税区分。既定は外税。 */
  unitPriceTaxMode: UnitPriceTaxMode;
  appliedUnitPriceId: string | null;
  applySurcharge: boolean;
  surchargeUnitPrice: number;
  appliedSurchargeTypeId: string | null;
  /** 加算区分名のスナップショット。 */
  surchargeNameSnapshot: string | null;
  lineAmount: number;
  surchargeAmount: number;
  taxCategoryId: string;
  /** 取引単位では計算しない（請求締め）。互換のため残し、通常は 0。 */
  taxAmount: number;
  /** 旧税込行合計。取引では lineAmount と同値。 */
  lineTotal: number;
  memo: string | null;
  internalMemo: string | null;
  auxiliaries: LineAuxiliaryQuantity[];
};

export function createSalesLine(init: Partial<SalesLine> = {}): SalesLine {
  return {
    id: EMPTY_GUID,
    documentId: EMPTY_GUID,
    specId: EMPTY_GUID,
    sourcePartnerId: null,
    quantity: Decimal.ZERO,
    unitPrice: Decimal.ZERO,
    unitPriceTaxMode: UnitPriceTaxMode.Exclusive,
    appliedUnitPriceId: null,
    applySurcharge: false,
    surchargeUnitPrice: 0,
    appliedSurchargeTypeId: null,
    surchargeNameSnapshot: null,
    lineAmount: 0,
    surchargeAmount: 0,
    taxCategoryId: EMPTY_GUID,
    taxAmount: 0,
    lineTotal: 0,
    memo: null,
    internalMemo: null,
    auxiliaries: [],
    ...init,
  };
}

export type SalesDocument = {
  id: string;
  /** 販売番号（S-年月-連番）。 */
  documentNumber: string;
  salesDate: DateOnly;
  customerId: string;
  defaultTaxCategoryId: string;
  roundingMethod: RoundingMethod;
  memo: string | null;
  internalMemo: string | null;
  /** 外税明細の lineAmount 合計。内税明細は含めない。 */
  taxExcludedTotal: number;
  /** 取引単位では 0。税額は請求締め。 */
  taxAmount: number;
  /** 内税明細の lineAmount 合計。外税明細は含めない。 */
  taxIncludedTotal: number;
  inclusionStatus: InclusionStatus;
  receivableCashStatus: CashStatus;
  /** 登録先の請求。未登録は null。 */
  settlementUnitId: string | null;
  /** 未出荷／出荷済。売掛状態とは別。新規既定＝Pending（未出荷）。 */
  shippingStatus: ShippingStatus;
  /** リビジョン番号（保存のたび増加）。 */
  revisionNumber: number;
  /** 登録日時。在庫変化ログの第 2 ソートキー。 */
  createdAt: Date;
  lines: SalesLine[];
};

export function createSalesDocument(init: Partial<SalesDocument> = {}): SalesDocument {
  return {
    id: EMPTY_GUID,
    documentNumber: "",
    salesDate: DEFAULT_DATE_ONLY,
    customerId: EMPTY_GUID,
    defaultTaxCategoryId: EMPTY_GUID,
    roundingMethod: RoundingMethod.Floor,
    memo: null,
    internalMemo: null,
    taxExcludedTotal: 0,
    taxAmount: 0,
    taxIncludedTotal: 0,
    inclusionStatus: InclusionStatus.NotIncluded,
    receivableCashStatus: CashStatus.Open,
    settlementUnitId: null,
    shippingStatus: ShippingStatus.Pending,
    revisionNumber: 1,
    createdAt: defaultDateTime(),
    lines: [],
    ...init,
  };
}
