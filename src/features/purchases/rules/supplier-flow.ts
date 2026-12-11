// 責務: 仕入先ごとの流れの URL 条件の読み書きと、1 明細の確定の入力。設計 2026-12-09-supplier-flow §4.2・§4.5
import { z } from "zod";

import { Id } from "@/core/id";
import type { DateOnly } from "@/core/primitives";

import { Decimal } from "@/core/decimal";
import { formatLineAmount, totalLines } from "@/core/document-amounts";
import { DecimalText, DECIMAL_MESSAGE, Version } from "@/core/decimal-text";
import { parsePeriod, pick, type Query } from "@/core/list-query";

/** 1 画面の行の上限（仕入・販売それぞれ） */
export const FLOW_ROW_LIMIT = 500;

export type SupplierFlowFilter = { partnerId: string | null; itemId: string | null; from: DateOnly; to: DateOnly };

export function parseFlowFilter(query: Query, today: DateOnly): SupplierFlowFilter {
  return {
    partnerId: pick(Id, query.partner) ?? null,
    itemId: pick(Id, query.item) ?? null,
    ...parsePeriod(query, today),
  };
}

export function toFlowQuery(f: SupplierFlowFilter): string {
  const p = new URLSearchParams();
  if (f.partnerId) p.set("partner", f.partnerId);
  if (f.itemId) p.set("item", f.itemId);
  p.set("from", f.from);
  p.set("to", f.to);
  return p.toString();
}

/** 清算重量は空なら未確定に戻す（WinUI Q-059） */
export const SettleLineInput = z.object({
  documentId: Id,
  version: Version,
  lineId: Id,
  quantity: DecimalText,
  unitPrice: DecimalText.refine((d) => d !== null, DECIMAL_MESSAGE),
});
export type SettleLineInput = z.infer<typeof SettleLineInput>;

/** 単価の表示。0 は未入力 */
export const flowUnitPriceText = (unitPrice: string): string => (unitPrice === "0" ? "単価未入力" : unitPrice);

/** 行の金額の表示。未確定（null）は空（清算重量の列が「未確定」を出す） */
export const flowAmountText = (amount: number | null, mode: "exclusive" | "inclusive"): string =>
  amount === null ? "" : formatLineAmount(amount, mode);

/** 差（総重量 − 紐づいた kg）。総重量・紐づいた kg・清算重量は同じでなくてよいので、負でも警告しない（設計 2026-12-11 §4.1） */
export const flowDifferenceText = (grossQuantity: string | null, allocatedQuantity: string): string =>
  grossQuantity === null ? "" : Decimal.parse(grossQuantity).sub(Decimal.parse(allocatedQuantity)).toKey();

type FlowTotals = {
  gross: string;
  settled: string;
  taxExcluded: number;
  taxIncluded: number;
  unsettledCount: number;
};

/** 仕入の合計の 1 行。金額は税区分ごと（伝票・一覧と同じ） */
export function flowPurchaseTotalText(t: FlowTotals): string {
  const amount = totalLines({ taxExcluded: t.taxExcluded, taxIncluded: t.taxIncluded, unconfirmed: false }).join("／");
  return `総重量 ${t.gross}・清算重量 ${t.settled}・金額 ${amount}・未確定 ${t.unsettledCount} 件`;
}
