// 責務: 仕入先ごとの流れの URL 条件の読み書きと、1 明細の確定の入力。設計 2026-12-09-supplier-flow §4.2・§4.5
import { z } from "zod";

import { Id } from "@/core/id";
import type { DateOnly } from "@/core/primitives";

import { DecimalText, DECIMAL_MESSAGE, Version } from "./purchase-input";
import { parsePeriod, pick, type Query } from "./purchase-list";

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
