// 責務: 入金繰越額（F-052）と、請求／支払の繰越（候補・受入 − 払出・サマリの行・文言・入力の検証）。
//       WinUI 版 SettlementBalanceService（ComputeCashCarryoverApplied・IsCarryoverSourceCandidate・ComputeCarryover*）・Detail.xaml.cs・UiCopy と同じ結果。純粋関数だけ
import { z } from "zod";

import { formatYen } from "@/core/decimal";
import { Version } from "@/core/decimal-text";
import { Id } from "@/core/id";
import type { DateOnly } from "@/core/primitives";

import type { UnitAllocation } from "./cash";
import type { Side } from "./settlement-close";

/** 取り消していない正の入金から、入金日より後の日に充てた額の合計（請求／支払の充当は同じ side の入金だけなので値は 1 つ） */
export const cashCarryoverApplied = (
  allocations: readonly Pick<
    UnitAllocation,
    "entryDate" | "allocationDate" | "amount" | "entryAmount" | "entryCancelled"
  >[],
): number =>
  allocations
    .filter((a) => !a.entryCancelled && a.entryAmount > 0 && a.allocationDate > a.entryDate)
    .reduce((sum, a) => sum + a.amount, 0);

export const cashCarryoverLabel = (side: Side): string => (side === "receivable" ? "入金繰越額" : "支払繰越額");

// ---- 繰越（請求／支払の間。設計 §4.5・§4.7） ----

/** 取り消していない繰越 */
export type CarryoverLink = { id: string; fromUnitId: string; toUnitId: string; amount: number; date: DateOnly };

export type CarryoverSourceUnit = {
  id: string;
  side: Side;
  partnerId: string;
  issueDate: DateOnly;
  unitNumber: string;
  voided: boolean;
  amountUnconfirmed: boolean;
  difference: number;
};

/** 元の候補か（SBS:732-747）。清算重量未確定の支払は Web だけ外す（仮決定 42） */
export function isCarryoverCandidate(
  to: { id: string; side: Side; partnerId: string; issueDate: DateOnly },
  from: CarryoverSourceUnit,
  links: readonly CarryoverLink[],
): boolean {
  if (from.id === to.id || from.side !== to.side || from.partnerId !== to.partnerId || from.voided) return false;
  if (!(from.issueDate < to.issueDate) || from.difference <= 0) return false;
  if (from.side === "payable" && from.amountUnconfirmed) return false;
  if (links.some((l) => l.fromUnitId === from.id)) return false;
  // 循環: from へ繰越で入ってくる鎖をさかのぼって to に着かないこと
  const seen = new Set<string>();
  const stack = [from.id];
  while (stack.length > 0) {
    const id = stack.pop()!;
    if (seen.has(id)) continue;
    seen.add(id);
    for (const l of links) {
      if (l.toUnitId !== id) continue;
      if (l.fromUnitId === to.id) return false;
      stack.push(l.fromUnitId);
    }
  }
  return true;
}

const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** 発行日 → 番号（Ordinal。JS の文字列の比べ方） */
export const compareCarryoverSources = (
  a: { issueDate: DateOnly; unitNumber: string },
  b: { issueDate: DateOnly; unitNumber: string },
): number => cmp(a.issueDate, b.issueDate) || cmp(a.unitNumber, b.unitNumber);

/** 繰越 = 受入 − 払出（負にもなる）。WinUI の Compute_carryover_* の期待値を持つ入口。本番の受入 − 払出は rebalance.ts の closeAmounts */
export const carryoverAccepted = (unitId: string, links: readonly CarryoverLink[]): number =>
  links.reduce((sum, l) => sum + (l.toUnitId === unitId ? l.amount : 0) - (l.fromUnitId === unitId ? l.amount : 0), 0);

/** サマリの受入・払出の行。番号が無ければ「—」。並びは 日付 → id（仮決定 39） */
export function carryoverSummaryLines(
  unitId: string,
  links: readonly CarryoverLink[],
  numberOf: (unitId: string) => string | null,
) {
  const sorted = [...links].sort((a, b) => cmp(a.date, b.date) || cmp(a.id, b.id));
  return {
    receive: sorted
      .filter((l) => l.toUnitId === unitId)
      .map((l) => ({ label: `${numberOf(l.fromUnitId) ?? "—"} からの繰越額`, amount: l.amount })),
    payout: sorted
      .filter((l) => l.fromUnitId === unitId)
      .map((l) => ({ label: `${numberOf(l.toUnitId) ?? "—"} への繰越額`, amount: l.amount })),
  };
}

const unpaidLabel = (side: Side) => (side === "receivable" ? "未入金" : "未出金");

/** 繰越情報のカードの 1 行（WinUI Detail.xaml.cs:2372-2431）。受入なら相手は元、送出なら先 */
export function carryoverCardText(
  side: Side,
  row: { direction: "in" | "out"; date: DateOnly; amount: number; counterpartNumber: string; counterpartName: string },
): { head: string; party: string } {
  const incoming = row.direction === "in";
  return {
    head: `${row.date.replaceAll("-", "/")}  ${incoming ? "受入" : "送出"} · ${unpaidLabel(side)}  ${formatYen(row.amount)}`,
    party: `${incoming ? "元" : "先"}: ${row.counterpartNumber}  ${row.counterpartName}`,
  };
}

export const CARRYOVER_COPY = {
  bandTitle: "繰越の取込",
  bandButton: "繰越を取り込む",
  dialogTitle: "繰越の取込",
  confirmLabel: "取り込む",
  cancelLabel: "キャンセル",
  noneTitle: "未選択",
  noneMessage: "取り込む元を選んでください。",
  busy: "取り込んでいます…",
  doneTitle: "繰越完了",
  errorTitle: "繰越エラー",
  notCandidate: "繰越の条件を満たしていません。",
  cardTitle: "繰越情報",
  cardEmpty: "登録はありません",
  saveFirstNote: "保存してから繰越を取り込めます",
} as const;

export const carryoverBandText = (side: Side, count: number, total: number): string =>
  `同取引先に繰り越せる${unpaidLabel(side)}が ${count} 件（合計 ${formatYen(total)}）あります。全部取り込むと元の要精算が解消されます。`;

export const carryoverRowText = (side: Side, r: { unitNumber: string; name: string; difference: number }): string =>
  `${r.unitNumber}  ${r.name}（${unpaidLabel(side)} ${formatYen(r.difference)}）`;

export const carryoverDoneText = (n: number): string => `${n} 件を取り込みました。`;

export const carryoverErrorCopy = (e: { message: string }) => ({
  title: CARRYOVER_COPY.errorTitle,
  description: `${e.message}\n内容を確認して、もう一度操作してください。`,
});

/** fromUnitIds は 1 件以上・重複なし（先の額・元の差額は送らない。サーバーが計算し直す） */
export const ImportCarryoversInput = z.object({
  unitId: Id,
  side: z.enum(["receivable", "payable"]),
  version: Version,
  fromUnitIds: z
    .array(Id)
    .min(1, CARRYOVER_COPY.noneMessage)
    .refine((ids) => new Set(ids).size === ids.length, "同じ元が 2 回選ばれています"),
});
export type ImportCarryoversInput = z.infer<typeof ImportCarryoversInput>;
