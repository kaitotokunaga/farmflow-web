// 責務: 請求／支払の税率別税額・清算額（インボイス都合の締め計算）。WinUI 版 SettlementTaxService（FarmFlow.Domain/Services/SettlementTaxService.cs）
// 注: C# の多重定義は ComputeClearing／ComputeDocumentsTaxExcluded は省略可能な引数 documents、
//     ComputeAdjustmentsTaxExcluded は (unit) と (store, unit, lines?) を名前で分けた（後者は computeAdjustmentsTaxExcludedInStore）。
//     DateTime.Today は store.today に置き換える（D1）。
import type { AppDataStore } from "../abstractions/app-data-store";
import { Decimal } from "@/core/decimal";
import { DEFAULT_DATE_ONLY } from "@/core/date-only";
import {
  PurchaseKind,
  RoundingMethod,
  RoundingTarget,
  SettlementUnitKind,
  SettlementUnitLineSign,
  UnitPriceTaxMode,
} from "../enums/domain-enums";
import type { SettlementUnit, SettlementUnitLine } from "../entities/inventory-and-settlements";
import type { DateOnly } from "@/core/primitives";
import { resolveRoundingMethod, resolveTaxRatePercent, roundQuotient } from "./money-rounding";
import { isLineWeightUnconfirmedInStore } from "./purchase-weight-service";
import { SettlementDocumentLookup } from "./settlement-document-lookup";

export type TaxBucket = {
  taxCategoryId: string;
  nameSnapshot: string;
  ratePercent: Decimal;
  taxExcluded: number;
  taxAmount: number;
  taxIncluded: number;
};

export type ClearingResult = {
  documentsTaxExcluded: number;
  adjustmentsTaxExcluded: number;
  taxAmountTotal: number;
  clearingAmount: number;
  buckets: readonly TaxBucket[];
};

type Accumulator = { exclusive: number; inclusive: number };
/** C# の Dictionary<(Guid, decimal), Accumulator>。挿入順を保つ */
type Raw = Map<string, { taxCategoryId: string; rate: Decimal; acc: Accumulator }>;

const resolveIssueDate = (store: AppDataStore, unit: SettlementUnit): DateOnly =>
  unit.issueDate === DEFAULT_DATE_ONLY ? store.today : unit.issueDate;

const resolveMethod = (store: AppDataStore, unit: SettlementUnit, issueDate: DateOnly): RoundingMethod =>
  resolveRoundingMethod(
    store.roundingRules,
    unit.kind === SettlementUnitKind.Receivable ? RoundingTarget.Receivable : RoundingTarget.Payable,
    issueDate,
  );

const signedAmount = (line: SettlementUnitLine): number =>
  line.sign === SettlementUnitLineSign.Add ? line.amountExcludingTax : -line.amountExcludingTax;

function add(
  store: AppDataStore,
  target: Raw,
  mode: UnitPriceTaxMode,
  taxCategoryId: string,
  signed: number,
  taxDate: DateOnly,
): void {
  if (signed === 0) return;
  const rate = resolveTaxRatePercent(taxCategoryId, taxDate, store.taxCategories, store.taxRates);
  const key = `${taxCategoryId}|${rate.toKey()}`;
  let entry = target.get(key);
  if (entry === undefined) {
    entry = { taxCategoryId, rate, acc: { exclusive: 0, inclusive: 0 } };
    target.set(key, entry);
  }
  if (mode === UnitPriceTaxMode.Inclusive) entry.acc.inclusive += signed;
  else entry.acc.exclusive += signed;
}

export function computeClearing(
  store: AppDataStore,
  unit: SettlementUnit,
  documents: SettlementDocumentLookup = SettlementDocumentLookup.forUnit(store, unit),
): ClearingResult {
  const issueDate = resolveIssueDate(store, unit);
  const method = resolveMethod(store, unit, issueDate);
  const buckets: Raw = new Map();
  const docsExRaw: Raw = new Map();
  const adjExRaw: Raw = new Map();

  if (unit.kind === SettlementUnitKind.Payable) {
    for (const id of unit.documentIds) {
      const doc = documents.findPurchase(id);
      if (doc === null || doc.kind !== PurchaseKind.Purchase) continue;
      for (const line of doc.lines) {
        if (isLineWeightUnconfirmedInStore(store, line)) continue;
        add(store, buckets, line.unitPriceTaxMode, line.taxCategoryId, line.lineAmount, doc.purchaseDate);
        add(store, docsExRaw, line.unitPriceTaxMode, line.taxCategoryId, line.lineAmount, doc.purchaseDate);
      }
    }
  } else {
    for (const id of unit.documentIds) {
      const doc = documents.findSales(id);
      if (doc === null) continue;
      for (const line of doc.lines) {
        add(store, buckets, line.unitPriceTaxMode, line.taxCategoryId, line.lineAmount, doc.salesDate);
        add(store, docsExRaw, line.unitPriceTaxMode, line.taxCategoryId, line.lineAmount, doc.salesDate);
      }
    }
  }

  for (const line of unit.lines) {
    const signed = signedAmount(line);
    add(store, buckets, line.unitPriceTaxMode, line.taxCategoryId, signed, issueDate);
    add(store, adjExRaw, line.unitPriceTaxMode, line.taxCategoryId, signed, issueDate);
  }

  const resultBuckets: TaxBucket[] = [];
  let taxTotal = 0;
  let clearingTotal = 0;
  for (const { taxCategoryId, rate, acc } of buckets.values()) {
    const { taxExcluded, taxAmount, taxIncluded } = computeBucketAmounts(acc.exclusive, acc.inclusive, rate, method);
    const name = store.findTaxCategory(taxCategoryId)?.name ?? "";
    resultBuckets.push({ taxCategoryId, nameSnapshot: name, ratePercent: rate, taxExcluded, taxAmount, taxIncluded });
    taxTotal += taxAmount;
    clearingTotal += taxIncluded;
  }

  return {
    documentsTaxExcluded: sumTaxExcluded(docsExRaw, method),
    adjustmentsTaxExcluded: sumTaxExcluded(adjExRaw, method),
    taxAmountTotal: taxTotal,
    clearingAmount: clearingTotal,
    buckets: resultBuckets,
  };
}

/**
 * 税率バケット1件: 外税は税込換算（途中端数なし）し内税と合算 → 消費税端数1回 → 表示用税込整数化。
 * 外税のみのときは税抜×税率と同値。三重分岐はせずこの1式で扱う。
 * 税込 = (内税×100 + 外税×(100+率)) ÷ 100 = n ÷ 100 として分母に畳む（D5）。
 */
export function computeBucketAmounts(
  exclusiveSigned: number,
  inclusiveSigned: number,
  ratePercent: Decimal,
  method: RoundingMethod,
): { taxExcluded: number; taxAmount: number; taxIncluded: number } {
  const hundred = Decimal.fromInt(100);
  const n = Decimal.fromInt(inclusiveSigned)
    .mul(hundred)
    .add(Decimal.fromInt(exclusiveSigned).mul(hundred.add(ratePercent)));
  if (ratePercent.isZero()) {
    const zeroIncluded = roundQuotient(n, hundred, method);
    return { taxExcluded: zeroIncluded, taxAmount: 0, taxIncluded: zeroIncluded };
  }

  const absN = n.abs();
  const absTax = roundQuotient(absN.mul(ratePercent), hundred.mul(hundred.add(ratePercent)), method);
  const absDisplay = roundQuotient(absN, hundred, method);
  const sign = n.sign() < 0 ? -1 : 1;
  // C# の int に -0 は無い。0 に丸まった負の値を +0 にする（`+ 0` で -0 → +0）
  const tax = sign * absTax + 0;
  const display = sign * absDisplay + 0;
  return { taxExcluded: display - tax, taxAmount: tax, taxIncluded: display };
}

function sumTaxExcluded(raw: Raw, method: RoundingMethod): number {
  let total = 0;
  for (const { rate, acc } of raw.values())
    total += computeBucketAmounts(acc.exclusive, acc.inclusive, rate, method).taxExcluded;
  return total;
}

export const computeDocumentsTaxExcluded = (
  store: AppDataStore,
  unit: SettlementUnit,
  documents: SettlementDocumentLookup = SettlementDocumentLookup.forUnit(store, unit),
): number => computeClearing(store, unit, documents).documentsTaxExcluded;

/** C# の ComputeAdjustmentsTaxExcluded(unit)。外税のみの調整行は AmountExcludingTax の符号付き合計（互換） */
export function computeAdjustmentsTaxExcluded(unit: SettlementUnit): number {
  if (unit.lines.every((l) => l.unitPriceTaxMode === UnitPriceTaxMode.Exclusive))
    return unit.lines.reduce((sum, l) => sum + signedAmount(l), 0);
  throw new Error("内税調整行を含む場合は store 付きの ComputeAdjustmentsTaxExcluded を使う");
}

/** C# の ComputeAdjustmentsTaxExcluded(store, unit[, lines])。 */
export function computeAdjustmentsTaxExcludedInStore(
  store: AppDataStore,
  unit: SettlementUnit,
  lines: Iterable<SettlementUnitLine> = unit.lines,
): number {
  const issueDate = resolveIssueDate(store, unit);
  const method = resolveMethod(store, unit, issueDate);
  const raw: Raw = new Map();
  for (const line of lines) add(store, raw, line.unitPriceTaxMode, line.taxCategoryId, signedAmount(line), issueDate);
  return sumTaxExcluded(raw, method);
}
