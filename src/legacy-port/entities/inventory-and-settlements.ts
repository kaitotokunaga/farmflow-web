// 責務: 在庫調整・請求／支払（SettlementUnit とその周辺）・入金／相殺／繰越・編集ログ・プレゼンス。WinUI 版 FarmFlow.Domain.Entities（FarmFlow.Domain/Entities/InventoryAndSettlements.cs）
// 注: C# の `DateOnly default` は "0001-01-01"（DEFAULT_DATE_ONLY）で表す。
//     NormalizeTransferDueDate は C# が DateTime.Today を読むため、Web 版は today を引数で受ける（D1）。
//     IsDelivered／IsCashSettled／TaxIncludedContribution（C# の計算プロパティ）は同名の関数にした。
import { DEFAULT_DATE_ONLY, defaultDateTime } from "@/core/date-only";
import { Decimal } from "@/core/decimal";
import {
  AdjustmentReason,
  CashProgressStatus,
  DeliveryStatus,
  EditLogAction,
  ReconciliationStatus,
  SettlementEntryKind,
  SettlementSealChoice,
  SettlementUnitKind,
  SettlementUnitLineSign,
  UnitPriceTaxMode,
} from "../enums/domain-enums";
import type { DateOnly } from "@/core/primitives";
import { EMPTY_GUID } from "../system-partners";

/** 棚卸調整の付帯行（名称・単位はスナップショット）。 */
export type InventoryAdjustmentAuxiliary = {
  auxiliaryQuantityTypeId: string;
  nameSnapshot: string;
  unitNameSnapshot: string;
  quantityBefore: Decimal;
  quantityAfter: Decimal;
  quantityDelta: Decimal;
};

export function createInventoryAdjustmentAuxiliary(
  init: Partial<InventoryAdjustmentAuxiliary> = {},
): InventoryAdjustmentAuxiliary {
  return {
    auxiliaryQuantityTypeId: EMPTY_GUID,
    nameSnapshot: "",
    unitNameSnapshot: "",
    quantityBefore: Decimal.ZERO,
    quantityAfter: Decimal.ZERO,
    quantityDelta: Decimal.ZERO,
    ...init,
  };
}

export type InventoryAdjustment = {
  id: string;
  specId: string;
  /** さつまいも・苗は必須。資材は null。 */
  partnerId: string | null;
  /** 記録時点の在庫数量（棚卸前など）。 */
  quantityBefore: Decimal;
  /** 調整後の在庫数量（棚卸後など）。 */
  quantityAfter: Decimal;
  /** 在庫算出に使う増減（After − Before）。 */
  quantityDelta: Decimal;
  reason: AdjustmentReason;
  memo: string | null;
  occurredAt: Date;
  /** 登録日時。在庫変化ログの第 2 ソートキー（DB 列なし・保存時に付与）。 */
  createdAt: Date;
  /** 付帯の棚卸前後・差異（区分が付帯 ON のとき）。 */
  auxiliaries: InventoryAdjustmentAuxiliary[];
};

export function createInventoryAdjustment(init: Partial<InventoryAdjustment> = {}): InventoryAdjustment {
  return {
    id: EMPTY_GUID,
    specId: EMPTY_GUID,
    partnerId: null,
    quantityBefore: Decimal.ZERO,
    quantityAfter: Decimal.ZERO,
    quantityDelta: Decimal.ZERO,
    reason: AdjustmentReason.Stocktake,
    memo: null,
    occurredAt: defaultDateTime(),
    createdAt: defaultDateTime(),
    auxiliaries: [],
    ...init,
  };
}

/** 請求／支払リビジョンの税率バケット税額 Snapshot（帳票正本）。 */
export type SettlementUnitTaxBucket = {
  taxCategoryId: string;
  nameSnapshot: string;
  ratePercent: Decimal;
  taxExcluded: number;
  taxAmount: number;
  taxIncluded: number;
};

export function createSettlementUnitTaxBucket(init: Partial<SettlementUnitTaxBucket> = {}): SettlementUnitTaxBucket {
  return {
    taxCategoryId: EMPTY_GUID,
    nameSnapshot: "",
    ratePercent: Decimal.ZERO,
    taxExcluded: 0,
    taxAmount: 0,
    taxIncluded: 0,
    ...init,
  };
}

/** 請求／支払の明細（手数料・運賃・値引き等）。 */
export type SettlementUnitLine = {
  id: string;
  /** 親の請求／支払 ID。 */
  unitId: string;
  /** 品目×規格。旧行は null のことがある。 */
  specId: string | null;
  name: string;
  /** 数量（調整行の数量）。 */
  quantity: Decimal;
  /** 単位マスタ ID（任意）。 */
  measureUnitId: string | null;
  /** 単位名称（表示用キャッシュ）。 */
  unitName: string;
  /** 単価。意味は unitPriceTaxMode に従う。金額＝数量×単価。 */
  unitPrice: Decimal;
  /** 単価・amountExcludingTax の税区分。既定は外税。 */
  unitPriceTaxMode: UnitPriceTaxMode;
  sign: SettlementUnitLineSign;
  /** 行金額。意味は unitPriceTaxMode に従う（外税＝税抜、内税＝税込）。 */
  amountExcludingTax: number;
  taxCategoryId: string;
  /** 行単体では計算しない（締め時に税率別合算）。互換のため残し、通常は 0。 */
  taxAmount: number;
  memo: string | null;
};

export function createSettlementUnitLine(init: Partial<SettlementUnitLine> = {}): SettlementUnitLine {
  return {
    id: EMPTY_GUID,
    unitId: EMPTY_GUID,
    specId: null,
    name: "",
    quantity: Decimal.ONE,
    measureUnitId: null,
    unitName: "",
    unitPrice: Decimal.ZERO,
    unitPriceTaxMode: UnitPriceTaxMode.Exclusive,
    sign: SettlementUnitLineSign.Add,
    amountExcludingTax: 0,
    taxCategoryId: EMPTY_GUID,
    taxAmount: 0,
    memo: null,
    ...init,
  };
}

/** C# の TaxIncludedContribution。税抜の寄与（加算＋／減算−）。税額は含めない。 */
export function taxIncludedContribution(line: SettlementUnitLine): number {
  return line.sign === SettlementUnitLineSign.Add ? line.amountExcludingTax : -line.amountExcludingTax;
}

/** マージ対象の取引明細。line_id は改訂で変わることがあるため spec／仕入先も保持。 */
export type SettlementPrintMergeMember = {
  documentId: string;
  lineId: string;
  specId: string;
  sourcePartnerId: string | null;
};

export function createSettlementPrintMergeMember(
  init: Partial<SettlementPrintMergeMember> = {},
): SettlementPrintMergeMember {
  return { documentId: EMPTY_GUID, lineId: EMPTY_GUID, specId: EMPTY_GUID, sourcePartnerId: null, ...init };
}

/** 請求書／支払明細書の明細マージグループ。 */
export type SettlementPrintMergeGroup = {
  id: string;
  /** 帳票上の日付。未指定はメンバーのうち一番新しい日付。 */
  displayDate: DateOnly | null;
  /** 帳票上の品目。未指定は元明細の品目。 */
  displayItemId: string | null;
  /** 帳票上の表示仕入先。未指定は元明細の仕入先のまま。 */
  displayPartnerId: string | null;
  memo: string | null;
  /** 品目に規格名を出すか。既定は出す。 */
  showSpec: boolean;
  sortOrder: number;
  members: SettlementPrintMergeMember[];
};

export function createSettlementPrintMergeGroup(
  init: Partial<SettlementPrintMergeGroup> = {},
): SettlementPrintMergeGroup {
  return {
    id: EMPTY_GUID,
    displayDate: null,
    displayItemId: null,
    displayPartnerId: null,
    memo: null,
    showSpec: true,
    sortOrder: 0,
    members: [],
    ...init,
  };
}

/** 未マージ明細の規格表示（区分の既定と違う行だけ保持）。 */
export type SettlementPrintLineSpec = {
  documentId: string;
  lineId: string;
  showSpec: boolean;
};

export function createSettlementPrintLineSpec(init: Partial<SettlementPrintLineSpec> = {}): SettlementPrintLineSpec {
  return { documentId: EMPTY_GUID, lineId: EMPTY_GUID, showSpec: true, ...init };
}

/** 請求／支払（買掛の束ね）。論理エンティティ＋最新リビジョン相当。 */
export type SettlementUnit = {
  id: string;
  kind: SettlementUnitKind;
  /** 請求番号（INV-年月-連番）／支払番号（PAY-年月-連番）。 */
  unitNumber: string;
  name: string;
  partnerId: string;
  /** 発行日。請求／支払で共通。未設定は "0001-01-01"。 */
  issueDate: DateOnly;
  /** 振込期日。請求のみ（支払は null）。発行日以上。 */
  transferDueDate: DateOnly | null;
  memo: string | null;
  /** 内部メモ。帳票には出さない。 */
  internalMemo: string | null;
  /** 帳票に印字する印鑑（丸印／角印／なし）。既定は丸印。 */
  sealChoice: SettlementSealChoice;
  /** 所属する仕入取引または販売取引 ID（参照。明細金額は取引側）。 */
  documentIds: string[];
  lines: SettlementUnitLine[];
  /** 印刷内容調整（帳票用マージ。正本の取引明細は変えない）。 */
  printMerges: SettlementPrintMergeGroup[];
  /** 未マージ行の規格表示。無い行は区分の帳票印字既定。 */
  printLineSpecs: SettlementPrintLineSpec[];
  /** リビジョン番号（改訂のたび増加）。 */
  revisionNumber: number;
  /** 交付ステータス（明示。請求書／支払明細書を渡したか）。 */
  deliveryStatus: DeliveryStatus;
  /** 一度でも入金済／出金済になったか。要精算判定に使う。 */
  hasBeenFullySettled: boolean;
  /** 精算状態（再計算で更新）。 */
  reconciliationStatus: ReconciliationStatus;
  /** 入金／出金進み（再計算で導出キャッシュ）。 */
  cashProgress: CashProgressStatus;
  // --- 導出金額 Snapshot（再計算時に確定） ---
  documentsTotalExcludingTax: number;
  adjustmentsTotalExcludingTax: number;
  taxTotal: number;
  /** 清算額（相殺・繰越前）。 */
  clearingAmount: number;
  /** 税率バケット別税額 Snapshot（帳票の税額正本）。 */
  taxBuckets: SettlementUnitTaxBucket[];
  offsetAmount: number;
  /** 繰越反映（受入は正）。 */
  carryoverAmount: number;
  /** 請求対象額／支払対象額 Snapshot。 */
  targetAmount: number;
  /** 当該請求／支払への有効な充当合計（符号付き）。 */
  allocatedCashTotal: number;
  /** 対象額 − 現金累計。 */
  difference: number;
};

export function createSettlementUnit(init: Partial<SettlementUnit> = {}): SettlementUnit {
  return {
    id: EMPTY_GUID,
    kind: SettlementUnitKind.Receivable,
    unitNumber: "",
    name: "",
    partnerId: EMPTY_GUID,
    issueDate: DEFAULT_DATE_ONLY,
    transferDueDate: null,
    memo: null,
    internalMemo: null,
    sealChoice: SettlementSealChoice.Round,
    documentIds: [],
    lines: [],
    printMerges: [],
    printLineSpecs: [],
    revisionNumber: 1,
    deliveryStatus: DeliveryStatus.Undelivered,
    hasBeenFullySettled: false,
    reconciliationStatus: ReconciliationStatus.Normal,
    cashProgress: CashProgressStatus.Unpaid,
    documentsTotalExcludingTax: 0,
    adjustmentsTotalExcludingTax: 0,
    taxTotal: 0,
    clearingAmount: 0,
    taxBuckets: [],
    offsetAmount: 0,
    carryoverAmount: 0,
    targetAmount: 0,
    allocatedCashTotal: 0,
    difference: 0,
    ...init,
  };
}

/** C# の IsDelivered。いま渡した帳票と内容が一致している（再交付必要は含まない）。 */
export function isDelivered(unit: SettlementUnit): boolean {
  return unit.deliveryStatus === DeliveryStatus.Delivered;
}

/** C# の IsCashSettled。互換: 入金済／出金済か。 */
export function isCashSettled(unit: SettlementUnit): boolean {
  return unit.cashProgress === CashProgressStatus.Paid;
}

/** 請求は振込期日を発行日以上に揃える。支払は持たない。today は C# の DateTime.Today の代わり。 */
export function normalizeTransferDueDate(unit: SettlementUnit, today: DateOnly): void {
  if (unit.kind !== SettlementUnitKind.Receivable) {
    unit.transferDueDate = null;
    return;
  }

  if (unit.issueDate === DEFAULT_DATE_ONLY) unit.issueDate = today;

  // ISO 形式の DateOnly は文字列比較で日付順になる
  if (unit.transferDueDate === null || unit.transferDueDate < unit.issueDate) unit.transferDueDate = unit.issueDate;
}

/** 入金／支払／相殺／繰越トランザクション（確定額不変。論理エンティティ紐づけ）。 */
export type SettlementEntry = {
  id: string;
  kind: SettlementEntryKind;
  entryDate: DateOnly;
  primaryPartnerId: string;
  memo: string | null;
  /** 相殺は初回確定額。最新額は世代（isLatest）。それ以外の TX は確定額不変。 */
  amount: number;
  /** 取消済み（累計から除外）。 */
  isCancelled: boolean;
  /** 取消時刻。監査用。業務日の代用にしない。 */
  cancelledAt: Date | null;
  /** 打ち間違い修正で置き換えた元 TX。 */
  replacesEntryId: string | null;
  /** 相殺・繰越（先）で参照する請求。入金 TX では使わない。 */
  receivableUnitId: string | null;
  /** 相殺・繰越（先）で参照する支払。支払 TX では使わない。 */
  payableUnitId: string | null;
  /** 繰越の元請求／支払。 */
  carryoverFromUnitId: string | null;
  /** 繰越の先請求／支払。 */
  carryoverToUnitId: string | null;
  /** 登録時刻。取引先ログの同一日順。 */
  createdAt: Date;
};

export function createSettlementEntry(init: Partial<SettlementEntry> = {}): SettlementEntry {
  return {
    id: EMPTY_GUID,
    kind: SettlementEntryKind.Receipt,
    entryDate: DEFAULT_DATE_ONLY,
    primaryPartnerId: EMPTY_GUID,
    memo: null,
    amount: 0,
    isCancelled: false,
    cancelledAt: null,
    replacesEntryId: null,
    receivableUnitId: null,
    payableUnitId: null,
    carryoverFromUnitId: null,
    carryoverToUnitId: null,
    createdAt: defaultDateTime(),
    ...init,
  };
}

/** 入金 TX→請求、または支払 TX→支払の充当。額は不変。変更は取消＋新行。 */
export type SettlementAllocation = {
  id: string;
  entryId: string;
  receivableUnitId: string | null;
  payableUnitId: string | null;
  amount: number;
  /** 請求／支払へ割り付けた業務日。即時充当は入金日。充当日 ≥ 入金日。 */
  allocationDate: DateOnly;
  isCancelled: boolean;
  /** 登録時刻。業務日の代用にしない。 */
  createdAt: Date;
  cancelledAt: Date | null;
};

export function createSettlementAllocation(init: Partial<SettlementAllocation> = {}): SettlementAllocation {
  return {
    id: EMPTY_GUID,
    entryId: EMPTY_GUID,
    receivableUnitId: null,
    payableUnitId: null,
    amount: 0,
    allocationDate: DEFAULT_DATE_ONLY,
    isCancelled: false,
    createdAt: defaultDateTime(),
    cancelledAt: null,
    ...init,
  };
}

/** 正の入金／出金 TX↔負の返金／返還 TX。額は不変。変更は取消＋新行。 */
export type SettlementRefundAllocation = {
  id: string;
  sourceEntryId: string;
  refundEntryId: string;
  amount: number;
  isCancelled: boolean;
  createdAt: Date;
  cancelledAt: Date | null;
};

export function createSettlementRefundAllocation(
  init: Partial<SettlementRefundAllocation> = {},
): SettlementRefundAllocation {
  return {
    id: EMPTY_GUID,
    sourceEntryId: EMPTY_GUID,
    refundEntryId: EMPTY_GUID,
    amount: 0,
    isCancelled: false,
    createdAt: defaultDateTime(),
    cancelledAt: null,
    ...init,
  };
}

/** 相殺論理 TX の金額世代。業務の最新額は isLatest。 */
export type SettlementOffsetGeneration = {
  id: string;
  entryId: string;
  generationNumber: number;
  amount: number;
  isLatest: boolean;
};

export function createSettlementOffsetGeneration(
  init: Partial<SettlementOffsetGeneration> = {},
): SettlementOffsetGeneration {
  return { id: EMPTY_GUID, entryId: EMPTY_GUID, generationNumber: 0, amount: 0, isLatest: true, ...init };
}

export type EditLogEntry = {
  id: string;
  occurredAt: Date;
  targetSummary: string;
  beforeSummary: string;
  afterSummary: string;
  action: EditLogAction;
};

export function createEditLogEntry(init: Partial<EditLogEntry> = {}): EditLogEntry {
  return {
    id: EMPTY_GUID,
    occurredAt: defaultDateTime(),
    targetSummary: "",
    beforeSummary: "",
    afterSummary: "",
    action: EditLogAction.Create,
    ...init,
  };
}

/** 作業中ハートビート（ADR-0005）。利用者名は持たない。 */
export type EditPresence = {
  id: string;
  targetType: string;
  targetId: string;
  machineId: string;
  lastHeartbeatAt: Date;
};

export function createEditPresence(init: Partial<EditPresence> = {}): EditPresence {
  return {
    id: EMPTY_GUID,
    targetType: "",
    targetId: EMPTY_GUID,
    machineId: "",
    lastHeartbeatAt: defaultDateTime(),
    ...init,
  };
}
