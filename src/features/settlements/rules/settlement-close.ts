// 責務: 請求／支払の締めの計算（税率バケット・清算額・対象額・決済の状態）と番号の形。WinUI 版 SettlementTaxService.ComputeClearing と
//       SettlementBalanceService.ApplyDerivedAmounts と同じ結果。入力は最終形（充当・相殺・繰越を含む。清算 1 は空で渡す）
import { Decimal } from "@/core/decimal";
import type { TaxMode } from "@/core/document-amounts";
import { periodOf } from "@/core/document-number";
import {
  resolveRoundingMethod,
  resolveTaxRatePercent,
  roundQuotient,
  type RoundingMethod,
} from "@/core/money-rounding";
import type { DateOnly } from "@/core/primitives";

import type { DeliveryStatus } from "./delivery-status";

export type Side = "receivable" | "payable";
export type CashProgress = "unpaid" | "partial" | "paid";

export type TaxCategoryRates = {
  id: string;
  name: string;
  isZeroRate: boolean;
  rates: { effectiveFrom: DateOnly; ratePercent: string }[];
};
export type RoundingRuleRow = { target: "receivable" | "payable"; effectiveFrom: DateOnly; method: RoundingMethod };

export type CloseInput = {
  side: Side;
  issueDate: DateOnly;
  roundingRules: readonly RoundingRuleRow[];
  taxCategories: readonly TaxCategoryRates[];
  /** 未確定の明細は lineAmount null */
  documents: readonly {
    date: DateOnly;
    lines: readonly { taxCategoryId: string; unitPriceTaxMode: TaxMode; lineAmount: number | null }[];
  }[];
  adjustments: readonly {
    taxCategoryId: string;
    unitPriceTaxMode: TaxMode;
    sign: "add" | "subtract";
    amount: number;
  }[];
  allocations: readonly { amount: number }[];
  /** 相殺の今の世代の額 */
  offsets: readonly { latestAmount: number }[];
  carryovers: readonly { amount: number; direction: "in" | "out" }[];
  hasBeenFullySettled: boolean;
};

export type TaxBucket = {
  taxCategoryId: string;
  name: string;
  ratePercent: Decimal;
  taxExcluded: number;
  taxAmount: number;
  taxIncluded: number;
};

export type CloseResult = {
  amounts: {
    documentsTotal: number;
    adjustmentsTotal: number;
    taxTotal: number;
    clearingAmount: number;
    offsetAmount: number;
    carryoverAmount: number;
    targetAmount: number;
    amountUnconfirmed: boolean;
  };
  taxBuckets: TaxBucket[];
  state: {
    allocatedTotal: number;
    difference: number;
    cashProgress: CashProgress;
    needsSettlement: boolean;
    hasBeenFullySettled: boolean;
    /** 未確定のまま充当がある → 交付を未交付に戻す（WinUI の TrySystemResetUndelivered） */
    resetsDelivery: boolean;
  };
};

export type SettlementState = CloseResult["state"];

const HUNDRED = Decimal.fromInt(100);

/**
 * 税率バケット 1 つ: 外税を税込に換算して内税と足し、税の端数を 1 回だけ丸める。
 * 税込 = (内税×100 + 外税×(100+率)) ÷ 100 = n ÷ 100 として分母に畳む。
 */
export function computeBucketAmounts(
  exclusive: number,
  inclusive: number,
  ratePercent: Decimal,
  method: RoundingMethod,
): { taxExcluded: number; taxAmount: number; taxIncluded: number } {
  const n = Decimal.fromInt(inclusive)
    .mul(HUNDRED)
    .add(Decimal.fromInt(exclusive).mul(HUNDRED.add(ratePercent)));
  if (ratePercent.isZero()) {
    const included = roundQuotient(n, HUNDRED, method);
    return { taxExcluded: included, taxAmount: 0, taxIncluded: included };
  }
  const absN = n.abs();
  const absTax = roundQuotient(absN.mul(ratePercent), HUNDRED.mul(HUNDRED.add(ratePercent)), method);
  const absIncluded = roundQuotient(absN, HUNDRED, method);
  const sign = n.sign() < 0 ? -1 : 1;
  // C# の int に -0 は無い。`+ 0` で -0 を +0 にする
  const tax = sign * absTax + 0;
  const included = sign * absIncluded + 0;
  return { taxExcluded: included - tax, taxAmount: tax, taxIncluded: included };
}

export function deriveCashProgress(
  target: number,
  cash: number,
  hasBeenFullySettled: boolean,
  amountUnconfirmed: boolean,
): CashProgress {
  if (amountUnconfirmed) return cash > 0 ? "partial" : "unpaid";
  const difference = target - cash;
  if (difference === 0) return "paid";
  if (cash === 0) return target > 0 ? "unpaid" : "paid";
  if (difference < 0) return hasBeenFullySettled ? "paid" : "partial";
  return "partial";
}

/** 充当から決済の状態を導く（WinUI SettlementBalanceService の状態の部分）。締めと、入出金だけの書き戻しで同じものを使う */
export function deriveSettlementState(i: {
  targetAmount: number;
  amountUnconfirmed: boolean;
  allocations: readonly { amount: number }[];
  hasBeenFullySettled: boolean;
}): SettlementState {
  const cash = i.allocations.reduce((s, a) => s + a.amount, 0);
  const difference = i.targetAmount - cash;
  const cashProgress = deriveCashProgress(i.targetAmount, cash, i.hasBeenFullySettled, i.amountUnconfirmed);
  const hasBeenFullySettled =
    i.amountUnconfirmed && cash === 0 ? false : cashProgress === "paid" ? true : i.hasBeenFullySettled;
  const resetsDelivery = i.amountUnconfirmed && cash > 0;
  return {
    allocatedTotal: cash,
    difference,
    cashProgress,
    needsSettlement: hasBeenFullySettled && (difference > 0 || resetsDelivery),
    hasBeenFullySettled,
    resetsDelivery,
  };
}

type Acc = { taxCategoryId: string; rate: Decimal; exclusive: number; inclusive: number };

/** 相殺額 = 相殺の最新の額の合計、繰越額 = 受入 − 払出、対象額 = 清算額 − 相殺 + 繰越（SBS:80-81。相手の締め直しも同じ式） */
export function closeAmounts(i: {
  clearingAmount: number;
  offsets: CloseInput["offsets"];
  carryovers: CloseInput["carryovers"];
}): { offsetAmount: number; carryoverAmount: number; targetAmount: number } {
  const offsetAmount = i.offsets.reduce((s, o) => s + o.latestAmount, 0);
  const carryoverAmount = i.carryovers.reduce((s, c) => s + (c.direction === "in" ? c.amount : -c.amount), 0);
  return { offsetAmount, carryoverAmount, targetAmount: i.clearingAmount - offsetAmount + carryoverAmount };
}

export function closeSettlement(input: CloseInput): CloseResult {
  const method = resolveRoundingMethod(input.roundingRules, input.side, input.issueDate);
  const categories = new Map(
    input.taxCategories.map((c) => [
      c.id,
      {
        ...c,
        rates: c.rates.map((r) => ({ effectiveFrom: r.effectiveFrom, ratePercent: Decimal.parse(r.ratePercent) })),
      },
    ]),
  );

  const all = new Map<string, Acc>();
  const docsOnly = new Map<string, Acc>();
  const adjOnly = new Map<string, Acc>();
  const add = (targets: Map<string, Acc>[], taxCategoryId: string, mode: TaxMode, signed: number, date: DateOnly) => {
    if (signed === 0) return;
    const category = categories.get(taxCategoryId);
    const rate = resolveTaxRatePercent(category, category?.rates ?? [], date);
    const key = `${taxCategoryId}|${rate.toKey()}`;
    for (const target of targets) {
      let acc = target.get(key);
      if (!acc) target.set(key, (acc = { taxCategoryId, rate, exclusive: 0, inclusive: 0 }));
      if (mode === "inclusive") acc.inclusive += signed;
      else acc.exclusive += signed;
    }
  };

  let amountUnconfirmed = false;
  for (const doc of input.documents) {
    for (const line of doc.lines) {
      if (line.lineAmount === null) {
        if (input.side === "payable") amountUnconfirmed = true;
        continue;
      }
      add([all, docsOnly], line.taxCategoryId, line.unitPriceTaxMode, line.lineAmount, doc.date);
    }
  }
  for (const a of input.adjustments) {
    const signed = a.sign === "add" ? a.amount : -a.amount;
    add([all, adjOnly], a.taxCategoryId, a.unitPriceTaxMode, signed, input.issueDate);
  }

  const bucket = (acc: Acc) => computeBucketAmounts(acc.exclusive, acc.inclusive, acc.rate, method);
  const sumExcluded = (m: Map<string, Acc>) => [...m.values()].reduce((s, acc) => s + bucket(acc).taxExcluded, 0);

  const taxBuckets: TaxBucket[] = [...all.values()]
    .map((acc) => ({
      taxCategoryId: acc.taxCategoryId,
      name: categories.get(acc.taxCategoryId)?.name ?? "",
      ratePercent: acc.rate,
      ...bucket(acc),
    }))
    // 同じ率は名前の序数順（WinUI の StringComparer.Ordinal）
    .sort((a, b) => b.ratePercent.compare(a.ratePercent) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

  const taxTotal = taxBuckets.reduce((s, b) => s + b.taxAmount, 0);
  const clearingAmount = taxBuckets.reduce((s, b) => s + b.taxIncluded, 0);
  const { offsetAmount, carryoverAmount, targetAmount } = closeAmounts({
    clearingAmount,
    offsets: input.offsets,
    carryovers: input.carryovers,
  });
  const state = deriveSettlementState({
    targetAmount,
    amountUnconfirmed,
    allocations: input.allocations,
    hasBeenFullySettled: input.hasBeenFullySettled,
  });

  return {
    amounts: {
      documentsTotal: sumExcluded(docsOnly),
      adjustmentsTotal: sumExcluded(adjOnly),
      taxTotal,
      clearingAmount,
      offsetAmount,
      carryoverAmount,
      targetAmount,
      amountUnconfirmed,
    },
    taxBuckets,
    state,
  };
}

/** 番号 INV（請求）／PAY（支払）-{yyyyMM}-{連番 3 桁}。付け直しの判定は core の needsRenumber */
export function formatUnitNumber(side: Side, date: DateOnly, sequence: number): string {
  return `${side === "receivable" ? "INV" : "PAY"}-${periodOf(date)}-${String(sequence).padStart(3, "0")}`;
}

/** 伝票・請求／支払を直す前の「要精算の確認」が要るか。請求は交付済・再交付必要か決済済み、支払は決済済み、どちらも入出金・相殺があれば */
export function needsStatusResetWarning(u: {
  side: Side;
  deliveryStatus: DeliveryStatus;
  cashProgress: CashProgress;
  hasCashOrOffset: boolean;
}): boolean {
  if (u.hasCashOrOffset || u.cashProgress === "paid") return true;
  return u.side === "receivable" && u.deliveryStatus !== "undelivered";
}
