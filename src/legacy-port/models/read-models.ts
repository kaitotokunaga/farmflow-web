// 責務: 画面・帳票向けの読取モデル（在庫・ダッシュボード・通知・取引先活動・入出金の内訳）の型。WinUI 版 ReadModels（FarmFlow.Domain/Models/ReadModels.cs）
// 注: C# の計算プロパティ（`=>`）は同名の関数にした。`Quantity:0.###` は Decimal.formatMaxFraction(3)。
//     `RefundFactChoice`（record struct）は型のみ。`default(enum)` は先頭の値（0）。
import { DEFAULT_DATE_ONLY, defaultDateTime } from "@/core/date-only";
import { Decimal } from "@/core/decimal";
import {
  CashDisplayStatus,
  DashboardPeriod,
  DataFetchStatus,
  DeliveryStatus,
  InclusionStatus,
  InventoryChangeKind,
  NotificationKind,
  PartnerActivityLogKind,
  StockLevelStatus,
  type AdjustmentReason,
  type PurchaseWeightStatus,
  type SettlementUnitKind,
  type ShippingStatus,
} from "../enums/domain-enums";
import type { DateOnly } from "@/core/primitives";
import { EMPTY_GUID } from "../system-partners";
import type { DocumentLineDetailPart } from "../formatting/document-line-detail-display";
import { hidesDisplayName } from "../services/spec-rules";
import { isNullOrWhiteSpace } from "@/core/strings";

/** 付帯数量の表示用要約。 */
export type AuxiliaryQuantitySummary = {
  auxiliaryQuantityTypeId: string;
  name: string;
  quantity: Decimal;
  unitName: string;
};

export function createAuxiliaryQuantitySummary(init: Partial<AuxiliaryQuantitySummary> = {}): AuxiliaryQuantitySummary {
  return { auxiliaryQuantityTypeId: EMPTY_GUID, name: "", quantity: Decimal.ZERO, unitName: "", ...init };
}

export const auxiliaryQuantitySummaryDisplayText = (s: AuxiliaryQuantitySummary): string =>
  `${s.name} ${s.quantity.formatMaxFraction(3)}${s.unitName}`;

/** 変化ログ用（符号付き）。C# の `{Quantity:+0.###;-0.###;0}`。 */
export const auxiliaryQuantitySummaryDeltaDisplayText = (s: AuxiliaryQuantitySummary): string => {
  const q = s.quantity.sign();
  const text =
    q > 0 ? `+${s.quantity.formatMaxFraction(3)}` : q < 0 ? `-${s.quantity.abs().formatMaxFraction(3)}` : "0";
  return `${s.name} ${text}${s.unitName}`;
};

/** 在庫の読取モデル（規格×仕入先など原子キー）。 */
export type InventoryBalance = {
  specId: string;
  itemId: string;
  itemName: string;
  specName: string;
  categoryId: string;
  categoryName: string;
  partnerId: string | null;
  partnerName: string | null;
  unitName: string;
  quantity: Decimal;
  /** 当該原子キーの付帯数量残。 */
  auxiliarySummaries: readonly AuxiliaryQuantitySummary[];
};

export function createInventoryBalance(init: Partial<InventoryBalance> = {}): InventoryBalance {
  return {
    specId: EMPTY_GUID,
    itemId: EMPTY_GUID,
    itemName: "",
    specName: "",
    categoryId: EMPTY_GUID,
    categoryName: "",
    partnerId: null,
    partnerName: null,
    unitName: "",
    quantity: Decimal.ZERO,
    auxiliarySummaries: [],
    ...init,
  };
}

/** 品目カード内の原子キー内訳。 */
export type ItemInventoryBreakdownLine = {
  specId: string;
  partnerId: string | null;
  label: string;
  specName: string;
  partnerName: string | null;
  quantity: Decimal;
  unitName: string;
  auxiliarySummaries: readonly AuxiliaryQuantitySummary[];
  /** 品目全体数量に対する割合（0〜1。全体 0 のときは 0）。 */
  shareRatio: number;
};

export function createItemInventoryBreakdownLine(
  init: Partial<ItemInventoryBreakdownLine> = {},
): ItemInventoryBreakdownLine {
  return {
    specId: EMPTY_GUID,
    partnerId: null,
    label: "",
    specName: "",
    partnerName: null,
    quantity: Decimal.ZERO,
    unitName: "",
    auxiliarySummaries: [],
    shareRatio: 0,
    ...init,
  };
}

/** ホーム／在庫画面用：在庫カード（品目単位または品目×規格）。 */
export type ItemInventoryCard = {
  itemId: string;
  /** 品目×規格モード時のみ。品目単位では null。 */
  specId: string | null;
  itemName: string;
  /** 品目×規格モード時の規格名。品目単位では空。 */
  specName: string;
  categoryId: string;
  categoryName: string;
  unitName: string;
  quantity: Decimal;
  /** カード範囲の付帯数量残（併記用）。 */
  auxiliarySummaries: readonly AuxiliaryQuantitySummary[];
  maxQuantity: Decimal;
  lowQuantity: Decimal;
  status: StockLevelStatus;
  /** 棒グラフ用 0〜1（Max を 1 とした現在庫。Max 超は 1 超可）。 */
  barRatio: number;
  /** 棒グラフ上の下限位置 0〜1。 */
  lowMarkRatio: number;
  /** 内訳（品目単位: 仕入先×規格／資材: 規格。品目×規格: 仕入先）。 */
  breakdown: readonly ItemInventoryBreakdownLine[];
};

export function createItemInventoryCard(init: Partial<ItemInventoryCard> = {}): ItemInventoryCard {
  return {
    itemId: EMPTY_GUID,
    specId: null,
    itemName: "",
    specName: "",
    categoryId: EMPTY_GUID,
    categoryName: "",
    unitName: "",
    quantity: Decimal.ZERO,
    auxiliarySummaries: [],
    maxQuantity: Decimal.ZERO,
    lowQuantity: Decimal.ZERO,
    status: StockLevelStatus.Normal,
    barRatio: 0,
    lowMarkRatio: 0,
    breakdown: [],
    ...init,
  };
}

export const itemInventoryCardDisplayTitle = (c: ItemInventoryCard): string =>
  isNullOrWhiteSpace(c.specName) || hidesDisplayName(c.specName) ? c.itemName : `${c.itemName}　${c.specName}`;

/** 在庫変化ログ（仕入・販売・棚卸）。 */
export type InventoryChangeLogEntry = {
  occurredAt: Date;
  /** 登録日時（CreatedAt）。同一業務日の第 2 ソートキー。 */
  registeredAt: Date;
  kind: InventoryChangeKind;
  itemId: string;
  specId: string;
  specName: string;
  partnerId: string | null;
  partnerName: string | null;
  /** 販売ヘッダの得意先。仕入／収穫／棚卸は null。 */
  customerId: string | null;
  customerName: string | null;
  quantityDelta: Decimal;
  unitName: string;
  /** 当該変化に伴う付帯数量の増減（仕入＋／販売−）。 */
  auxiliaryDeltas: readonly AuxiliaryQuantitySummary[];
  summary: string;
  memo: string | null;
  documentId: string | null;
  /** 調整ログ（棚卸等）の ID。 */
  adjustmentId: string | null;
  quantityBefore: Decimal | null;
  quantityAfter: Decimal | null;
  adjustmentReason: AdjustmentReason | null;
};

export function createInventoryChangeLogEntry(init: Partial<InventoryChangeLogEntry> = {}): InventoryChangeLogEntry {
  return {
    occurredAt: defaultDateTime(),
    registeredAt: defaultDateTime(),
    kind: InventoryChangeKind.Purchase,
    itemId: EMPTY_GUID,
    specId: EMPTY_GUID,
    specName: "",
    partnerId: null,
    partnerName: null,
    customerId: null,
    customerName: null,
    quantityDelta: Decimal.ZERO,
    unitName: "",
    auxiliaryDeltas: [],
    summary: "",
    memo: null,
    documentId: null,
    adjustmentId: null,
    quantityBefore: null,
    quantityAfter: null,
    adjustmentReason: null,
    ...init,
  };
}

/** ダッシュボードの未算入行（仕入／販売）。 */
export type DashboardDocumentRow = {
  documentId: string;
  documentNumber: string;
  documentDate: DateOnly;
  deliveryDate: DateOnly | null;
  partnerName: string;
  partnerDetailText: string;
  detailLines: readonly DocumentLineDetailPart[];
  detailText: string;
  taxExcludedTotal: number;
  taxIncludedTotal: number;
  /** 清算重量未確定など、合計を表示できない。 */
  amountUnconfirmed: boolean;
  inclusionStatus: InclusionStatus;
  shippingStatus: ShippingStatus | null;
  /** 仕入のみ。清算重量の確定・未確定。 */
  weightStatus: PurchaseWeightStatus | null;
  isPurchase: boolean;
};

export function createDashboardDocumentRow(init: Partial<DashboardDocumentRow> = {}): DashboardDocumentRow {
  return {
    documentId: EMPTY_GUID,
    documentNumber: "",
    documentDate: DEFAULT_DATE_ONLY,
    deliveryDate: null,
    partnerName: "",
    partnerDetailText: "",
    detailLines: [],
    detailText: "",
    taxExcludedTotal: 0,
    taxIncludedTotal: 0,
    amountUnconfirmed: false,
    inclusionStatus: InclusionStatus.NotIncluded,
    shippingStatus: null,
    weightStatus: null,
    isPurchase: false,
    ...init,
  };
}

/** ダッシュボードの未入金／未出金行（請求／支払）。 */
export type DashboardSettlementRow = {
  settlementUnitId: string;
  unitNumber: string;
  issueDate: DateOnly;
  name: string;
  partnerName: string;
  /** 請求額／支払額（対象額）。 */
  targetAmount: number;
  /** 未入金／未出金の残（カード合計用）。 */
  remainAmount: number;
  /** 支払の金額未確定（清算重量未確定を含む）。 */
  amountUnconfirmed: boolean;
  deliveryStatus: DeliveryStatus;
  cashDisplayStatus: CashDisplayStatus;
  isReceivable: boolean;
};

export function createDashboardSettlementRow(init: Partial<DashboardSettlementRow> = {}): DashboardSettlementRow {
  return {
    settlementUnitId: EMPTY_GUID,
    unitNumber: "",
    issueDate: DEFAULT_DATE_ONLY,
    name: "",
    partnerName: "",
    targetAmount: 0,
    remainAmount: 0,
    amountUnconfirmed: false,
    deliveryStatus: DeliveryStatus.Undelivered,
    cashDisplayStatus: CashDisplayStatus.Unpaid,
    isReceivable: false,
    ...init,
  };
}

/** ダッシュボードの未充当カード（取引先）。 */
export type DashboardUnappliedRow = { partnerId: string; partnerName: string; amount: number };

export function createDashboardUnappliedRow(init: Partial<DashboardUnappliedRow> = {}): DashboardUnappliedRow {
  return { partnerId: EMPTY_GUID, partnerName: "", amount: 0, ...init };
}

/** ホームの仕入／支払・販売／請求カード用スナップショット。 */
export type DashboardCashSnapshot = {
  unincludedPayableTotal: number;
  unincludedPayableTaxIncluded: number;
  unincludedReceivableTotal: number;
  unincludedReceivableTaxIncluded: number;
  unpaidPayableTotal: number;
  unpaidPayableUnconfirmedCount: number;
  unpaidReceivableTotal: number;
  unappliedPayableTotal: number;
  unappliedReceivableTotal: number;
  unincludedPurchases: readonly DashboardDocumentRow[];
  unincludedSales: readonly DashboardDocumentRow[];
  unpaidPayables: readonly DashboardSettlementRow[];
  unpaidReceivables: readonly DashboardSettlementRow[];
  unappliedPayables: readonly DashboardUnappliedRow[];
  unappliedReceivables: readonly DashboardUnappliedRow[];
};

export function createDashboardCashSnapshot(init: Partial<DashboardCashSnapshot> = {}): DashboardCashSnapshot {
  return {
    unincludedPayableTotal: 0,
    unincludedPayableTaxIncluded: 0,
    unincludedReceivableTotal: 0,
    unincludedReceivableTaxIncluded: 0,
    unpaidPayableTotal: 0,
    unpaidPayableUnconfirmedCount: 0,
    unpaidReceivableTotal: 0,
    unappliedPayableTotal: 0,
    unappliedReceivableTotal: 0,
    unincludedPurchases: [],
    unincludedSales: [],
    unpaidPayables: [],
    unpaidReceivables: [],
    unappliedPayables: [],
    unappliedReceivables: [],
    ...init,
  };
}

export type NotificationItem = {
  id: string;
  kind: NotificationKind;
  title: string;
  subtitle: string | null;
  message: string;
  isWarning: boolean;
  relatedDocumentId: string | null;
  isPurchaseDocument: boolean;
  settlementUnitId: string | null;
  specId: string | null;
  itemId: string | null;
  partnerId: string | null;
};

export function createNotificationItem(init: Partial<NotificationItem> = {}): NotificationItem {
  return {
    id: EMPTY_GUID,
    kind: NotificationKind.NegativeInventory,
    title: "",
    subtitle: null,
    message: "",
    isWarning: false,
    relatedDocumentId: null,
    isPurchaseDocument: false,
    settlementUnitId: null,
    specId: null,
    itemId: null,
    partnerId: null,
    ...init,
  };
}

export type NotificationGroup = { label: string; isWarning: boolean; items: readonly NotificationItem[] };

export function createNotificationGroup(init: Partial<NotificationGroup> = {}): NotificationGroup {
  return { label: "", isWarning: false, items: [], ...init };
}

export type RecentOperationRow = {
  occurredAt: Date;
  businessDate: DateOnly | null;
  summary: string;
  partnerId: string | null;
  settlementUnitId: string | null;
  itemId: string | null;
};

export function createRecentOperationRow(init: Partial<RecentOperationRow> = {}): RecentOperationRow {
  return {
    occurredAt: defaultDateTime(),
    businessDate: null,
    summary: "",
    partnerId: null,
    settlementUnitId: null,
    itemId: null,
    ...init,
  };
}

export type RecentOperationGroup = { label: string; items: readonly RecentOperationRow[] };

export function createRecentOperationGroup(init: Partial<RecentOperationGroup> = {}): RecentOperationGroup {
  return { label: "", items: [], ...init };
}

export type DashboardSummary = {
  lastFetchedAt: Date;
  fetchStatus: DataFetchStatus;
  fetchStatusLabel: string;
  period: DashboardPeriod;
  periodLabel: string;
  periodFrom: DateOnly;
  periodTo: DateOnly;

  purchaseCountRecent: number;
  salesCountRecent: number;
  purchaseAmountRecent: number;
  salesAmountRecent: number;

  unpaidReceivableCount: number;
  unpaidPayableCount: number;
  receivableOpenTotal: number;
  payableOpenTotal: number;
  unconfirmedReceivableCount: number;
  unconfirmedPayableCount: number;
  unconfirmedReceivableTotal: number;
  unconfirmedPayableTotal: number;
  unappliedReceivableTotal: number;
  unappliedPayableTotal: number;
  receivableUnits: readonly DashboardSettlementRow[];
  payableUnits: readonly DashboardSettlementRow[];
  unconfirmedReceivableDocuments: readonly DashboardDocumentRow[];
  unconfirmedPayableDocuments: readonly DashboardDocumentRow[];
  unappliedReceivablePartners: readonly DashboardUnappliedRow[];
  unappliedPayablePartners: readonly DashboardUnappliedRow[];

  itemInventories: readonly ItemInventoryCard[];
  notifications: readonly NotificationItem[];
  notificationGroups: readonly NotificationGroup[];
  recentOperations: readonly RecentOperationRow[];
  recentOperationGroups: readonly RecentOperationGroup[];
  activeNotificationCount: number;

  topInventory: readonly InventoryBalance[];
};

export function createDashboardSummary(init: Partial<DashboardSummary> = {}): DashboardSummary {
  return {
    lastFetchedAt: defaultDateTime(),
    fetchStatus: DataFetchStatus.Online,
    fetchStatusLabel: "",
    period: DashboardPeriod.Day,
    periodLabel: "",
    periodFrom: DEFAULT_DATE_ONLY,
    periodTo: DEFAULT_DATE_ONLY,
    purchaseCountRecent: 0,
    salesCountRecent: 0,
    purchaseAmountRecent: 0,
    salesAmountRecent: 0,
    unpaidReceivableCount: 0,
    unpaidPayableCount: 0,
    receivableOpenTotal: 0,
    payableOpenTotal: 0,
    unconfirmedReceivableCount: 0,
    unconfirmedPayableCount: 0,
    unconfirmedReceivableTotal: 0,
    unconfirmedPayableTotal: 0,
    unappliedReceivableTotal: 0,
    unappliedPayableTotal: 0,
    receivableUnits: [],
    payableUnits: [],
    unconfirmedReceivableDocuments: [],
    unconfirmedPayableDocuments: [],
    unappliedReceivablePartners: [],
    unappliedPayablePartners: [],
    itemInventories: [],
    notifications: [],
    notificationGroups: [],
    recentOperations: [],
    recentOperationGroups: [],
    activeNotificationCount: 0,
    topInventory: [],
    ...init,
  };
}

/** 仕入印刷用（非永続）。 */
export type PurchasePrintPage = {
  partnerName: string;
  outputDate: DateOnly;
  totalAmount: number;
  companyName: string;
  companyAddress: string | null;
  companyPhone: string | null;
  representativeName: string | null;
  lines: PurchasePrintLine[];
};

export function createPurchasePrintPage(init: Partial<PurchasePrintPage> = {}): PurchasePrintPage {
  return {
    partnerName: "",
    outputDate: DEFAULT_DATE_ONLY,
    totalAmount: 0,
    companyName: "",
    companyAddress: null,
    companyPhone: null,
    representativeName: null,
    lines: [],
    ...init,
  };
}

export type PurchasePrintLine = {
  itemAndSpecLabel: string;
  quantity: Decimal;
  unitPrice: Decimal;
  lineAmount: number;
  taxCategoryLabel: string;
  taxAmount: number;
  lineTotal: number;
  memo: string | null;
};

export function createPurchasePrintLine(init: Partial<PurchasePrintLine> = {}): PurchasePrintLine {
  return {
    itemAndSpecLabel: "",
    quantity: Decimal.ZERO,
    unitPrice: Decimal.ZERO,
    lineAmount: 0,
    taxCategoryLabel: "",
    taxAmount: 0,
    lineTotal: 0,
    memo: null,
    ...init,
  };
}

/** ホーム実績用の日次集計（導出。正は伝票）。 */
export type DocumentDailyTotal = { bizDate: DateOnly; isSales: boolean; count: number; amount: number };

export function createDocumentDailyTotal(init: Partial<DocumentDailyTotal> = {}): DocumentDailyTotal {
  return { bizDate: DEFAULT_DATE_ONLY, isSales: false, count: 0, amount: 0, ...init };
}

export type PartnerActivitySummary = {
  partnerId: string;
  partnerName: string;
  isSupplier: boolean;
  isCustomer: boolean;
  receivableOpen: number;
  payableOpen: number;
  unassignedReceivableTaxExcluded: number;
  unassignedReceivableTaxIncluded: number;
  unassignedPayableTaxExcluded: number;
  unassignedPayableTaxIncluded: number;
  depositBalance: number;
  prepaidBalance: number;
  purchaseCount: number;
  payableTargetTotal: number;
  salesCount: number;
  receivableTargetTotal: number;
};

export function createPartnerActivitySummary(init: Partial<PartnerActivitySummary> = {}): PartnerActivitySummary {
  return {
    partnerId: EMPTY_GUID,
    partnerName: "",
    isSupplier: false,
    isCustomer: false,
    receivableOpen: 0,
    payableOpen: 0,
    unassignedReceivableTaxExcluded: 0,
    unassignedReceivableTaxIncluded: 0,
    unassignedPayableTaxExcluded: 0,
    unassignedPayableTaxIncluded: 0,
    depositBalance: 0,
    prepaidBalance: 0,
    purchaseCount: 0,
    payableTargetTotal: 0,
    salesCount: 0,
    receivableTargetTotal: 0,
    ...init,
  };
}

export type PartnerActivityLogRow = {
  kind: PartnerActivityLogKind;
  date: DateOnly;
  number: string;
  title: string;
  deliveryDate: DateOnly | null;
  detailLines: readonly DocumentLineDetailPart[];
  detailText: string | null;
  amount: number;
  /** 仕入／販売は DocumentTotalsDisplay。出庫は「—」。 */
  amountText: string;
  memo: string | null;
  documentId: string | null;
  settlementUnitId: string | null;
  unitKind: SettlementUnitKind | null;
  settlementEntryId: string | null;
  canEditCash: boolean;
  isCancelled: boolean;
  createdAt: Date;
};

export function createPartnerActivityLogRow(init: Partial<PartnerActivityLogRow> = {}): PartnerActivityLogRow {
  return {
    kind: PartnerActivityLogKind.Purchase,
    date: DEFAULT_DATE_ONLY,
    number: "",
    title: "",
    deliveryDate: null,
    detailLines: [],
    detailText: null,
    amount: 0,
    amountText: "",
    memo: null,
    documentId: null,
    settlementUnitId: null,
    unitKind: null,
    settlementEntryId: null,
    canEditCash: false,
    isCancelled: false,
    createdAt: defaultDateTime(),
    ...init,
  };
}

/** 入金／出金の打ち間違い修正で、結びつく返金を残すか。 */
export type RefundFactChoice = { refundEntryId: string; actuallyRefunded: boolean };

export type CashEntryClaimLine = { unitId: string; unitNumber: string; amount: number; allocationDate: DateOnly };

export function createCashEntryClaimLine(init: Partial<CashEntryClaimLine> = {}): CashEntryClaimLine {
  return { unitId: EMPTY_GUID, unitNumber: "", amount: 0, allocationDate: DEFAULT_DATE_ONLY, ...init };
}

export type CashEntryRefundLine = { refundEntryId: string; refundDate: DateOnly; amount: number };

export function createCashEntryRefundLine(init: Partial<CashEntryRefundLine> = {}): CashEntryRefundLine {
  return { refundEntryId: EMPTY_GUID, refundDate: DEFAULT_DATE_ONLY, amount: 0, ...init };
}

/** 1 件の入金／出金の内訳（充当・返金・未充当）。 */
export type CashEntryBreakdown = {
  amount: number;
  entryDate: DateOnly;
  claims: readonly CashEntryClaimLine[];
  refunds: readonly CashEntryRefundLine[];
  unallocated: number;
};

export function createCashEntryBreakdown(init: Partial<CashEntryBreakdown> = {}): CashEntryBreakdown {
  return { amount: 0, entryDate: DEFAULT_DATE_ONLY, claims: [], refunds: [], unallocated: 0, ...init };
}

export const cashEntryBreakdownClaimTotal = (b: CashEntryBreakdown): number =>
  b.claims.reduce((sum, c) => sum + c.amount, 0);
export const cashEntryBreakdownRefundTotal = (b: CashEntryBreakdown): number =>
  b.refunds.reduce((sum, r) => sum + r.amount, 0);
