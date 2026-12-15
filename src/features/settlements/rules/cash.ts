// 責務: 入金／出金と充当の規則（超過の充当を外す 2 回の計算・FIFO・登録の充当額・出せる条件）と、入力の検証・画面の文言。
//       WinUI 版 SettlementBalanceService（RecalculateUnit・UnallocateExcess・PostCash・ApplyPartnerBalance）と UiCopy と同じ結果。純粋関数だけ
import { z } from "zod";

import { Decimal, formatN0 } from "@/core/decimal";
import { formatDateSlash } from "@/core/date-only";
import { tryParseDecimalInput } from "@/core/decimal-input-parsing";
import { Id } from "@/core/id";
import { roundHalfEven } from "@/core/money-rounding";
import type { DateOnly } from "@/core/primitives";

import { deriveSettlementState, type CashProgress, type Side, type SettlementState } from "./settlement-close";
import { cashLabel, payableWeightBlocked, sideLabel } from "./settlement-input";
import { INPUT_ERROR_CAPTION } from "./settlement-text";

export type UnitAllocation = {
  id: string;
  cashEntryId: string;
  entryDate: DateOnly;
  entryCreatedAt: string;
  createdAt: string;
  amount: number;
  allocationDate: DateOnly;
};
export type FifoSource = { id: string; entryDate: DateOnly; createdAt: string; unallocated: number };
type Kept = { cashEntryId: string; amount: number; allocationDate: DateOnly };

const cmp = <T>(a: T, b: T) => (a < b ? -1 : a > b ? 1 : 0);
const yen = (n: number) => `${formatN0(Decimal.fromInt(n))} 円`;

/** 超過の充当を外す計画。入金日の新しい順 → 入金の作成時刻 → 充当の作成時刻 → id（どれも新しい方から）。一部なら取消＋残す額の行（充当日は元のまま） */
export function planUnallocation(
  allocations: readonly UnitAllocation[],
  excess: number,
): { cancelIds: string[]; keep: Kept[] } {
  const order = [...allocations].sort(
    (a, b) =>
      cmp(b.entryDate, a.entryDate) ||
      cmp(b.entryCreatedAt, a.entryCreatedAt) ||
      cmp(b.createdAt, a.createdAt) ||
      cmp(b.id, a.id),
  );
  const cancelIds: string[] = [];
  const keep: Kept[] = [];
  let remaining = excess;
  for (const a of order) {
    if (remaining <= 0) break;
    cancelIds.push(a.id);
    if (a.amount > remaining)
      keep.push({ cashEntryId: a.cashEntryId, amount: a.amount - remaining, allocationDate: a.allocationDate });
    remaining -= Math.min(a.amount, remaining);
  }
  return { cancelIds, keep };
}

/**
 * 締めた対象額と今の充当から状態を出す（WinUI RecalculateUnit の 2 回の計算）。1 回目の差額が負なら超過を外して 2 回目。
 * 旗は 1 回目の結果を 2 回目に渡し、交付を戻す判定は 2 回の OR（1 回目で立ったものは残る）
 */
export function settleWithCash(i: {
  targetAmount: number;
  amountUnconfirmed: boolean;
  hasBeenFullySettled: boolean;
  allocations: readonly UnitAllocation[];
}): { state: SettlementState; cancelIds: string[]; keep: Kept[]; released: number } {
  const first = deriveSettlementState(i);
  if (first.difference >= 0) return { state: first, cancelIds: [], keep: [], released: 0 };
  const { cancelIds, keep } = planUnallocation(i.allocations, -first.difference);
  const cancelled = new Set(cancelIds);
  const remaining = [...i.allocations.filter((a) => !cancelled.has(a.id)), ...keep];
  const second = deriveSettlementState({
    ...i,
    allocations: remaining,
    hasBeenFullySettled: first.hasBeenFullySettled,
  });
  return {
    state: { ...second, resetsDelivery: first.resetsDelivery || second.resetsDelivery },
    cancelIds,
    keep,
    released: first.allocatedTotal - second.allocatedTotal,
  };
}

/** 登録した入金／出金を充てる額。差額まで、余りは未充当 */
export const postCashAllocation = (amount: number, difference: number): number =>
  Math.min(amount, Math.max(0, difference));

/** 登録のダイアログの既定の金額（WinUI Detail.xaml.cs:2538） */
export const defaultCashAmount = (u: { difference: number; targetAmount: number }): number =>
  Math.max(1, u.difference > 0 ? u.difference : u.targetAmount);

/** 決済済みで要精算でない = 追加の登録はできない（対象 0 の請求も決済済み） */
export const isCashClosed = (u: { cashProgress: CashProgress; needsSettlement: boolean }): boolean =>
  u.cashProgress === "paid" && !u.needsSettlement;

export const balanceApplyAmount = (balance: number, difference: number): number =>
  Math.min(balance, Math.max(0, difference));

/** 未充当を充てられるか。請求は未充当・差額が正、支払はさらに決済済みでない（WinUI Detail.xaml.cs:2347-2352） */
export const canApplyBalance = (
  side: Side,
  u: { balance: number; difference: number; cashProgress: CashProgress },
): boolean => u.balance > 0 && u.difference > 0 && (side === "receivable" || u.cashProgress !== "paid");

/** 未充当を入金日の古い順（→ 作成時刻 → id）に、充当日より後の入金を飛ばして取る */
export function planFifo(
  sources: readonly FifoSource[],
  amount: number,
  date: DateOnly,
): { allocations: { cashEntryId: string; amount: number }[]; remaining: number } {
  const allocations: { cashEntryId: string; amount: number }[] = [];
  let remaining = amount;
  const order = [...sources].sort(
    (a, b) => cmp(a.entryDate, b.entryDate) || cmp(a.createdAt, b.createdAt) || cmp(a.id, b.id),
  );
  for (const s of order) {
    if (remaining <= 0) break;
    if (s.entryDate > date || s.unallocated <= 0) continue;
    const take = Math.min(s.unallocated, remaining);
    allocations.push({ cashEntryId: s.id, amount: take });
    remaining -= take;
  }
  return { allocations, remaining };
}

// 文言（WinUI UiCopy・Detail と同じ。Web で足したものは設計 §6）
export const CASH_MESSAGES = {
  allocationBeforeEntry: "充当日は、入金日／出金日より前にできません。",
  overBalance: "未充当の残高を超えて充てることはできません。",
  nonPositive: "充てる金額は0より大きくしてください。",
  zeroAmount: "金額は0より大きい値を入力してください。",
  allocationDateRequired: "充当日を入力してください。",
  // 伝票の AMOUNT_TOO_LARGE_MESSAGE（数量と単価）は入出金に合わないので別の文言（Web で足した）
  amountTooLarge: "金額が大きすぎます。",
} as const;
export const negativeCashMessage = (side: Side) =>
  side === "receivable"
    ? "お金を返す操作は、取引先詳細の返金から行ってください。"
    : "お金を戻してもらう操作は、取引先詳細の返還から行ってください。";
export const entryDateRequiredMessage = (side: Side) => `${cashLabel(side)}日を入力してください。`;
export const registerCashLabel = (side: Side) => `${cashLabel(side)}を登録`;
export const SETTLE_LABEL = "精算する";
export const CASH_BUSY = { post: "登録しています…", apply: "充てています…" } as const;

export const registerCashCopy = (side: Side) => ({
  title: `${cashLabel(side)}の登録`,
  fact: `この${sideLabel(side)}に${cashLabel(side)}を登録します。`,
  caption:
    side === "receivable"
      ? "入金日は実際に受け取った日です。この請求へ充当します。余った額は未充当入金になります。"
      : "出金日は実際に払った日です。この支払へ充当します。余った額は未充当出金になります。",
  prompt: "この内容で登録しますか？",
  dateLabel: `${cashLabel(side)}日 *`,
  amountLabel: `${cashLabel(side)}額（円）`,
  confirmLabel: "登録" as const,
  cancelLabel: "キャンセル" as const,
});

export const cashClosedCopy = (side: Side) => ({
  title: "登録できません",
  fact: `${cashLabel(side)}済のため、追加の${cashLabel(side)}は登録できません。`,
  caption: "金額を変えるときは、取引先詳細から打ち間違いの修正をします。",
});

/** 一覧の［入金を登録］を先に止める文言。未確定の支払 → クローズ扱いの順（WinUI List.xaml.cs:827-854）。止めないなら null */
export const listCashBlocked = (
  side: Side,
  u: { amountUnconfirmed: boolean; cashProgress: CashProgress; needsSettlement: boolean },
): { title: string; fact: string; caption: string } | null =>
  side === "payable" && u.amountUnconfirmed
    ? payableWeightBlocked("出金")
    : isCashClosed(u)
      ? cashClosedCopy(side)
      : null;

export const noRoomCopy = (side: Side) => ({
  title: "充当" as const,
  message: `未充当${cashLabel(side)}を充てられる残高、またはまだ${cashLabel(side)}されていない額がありません。`,
});

export const applyBalanceCopy = (
  side: Side,
  u: { unitNumber: string; balance: number; room: number; amount: number },
) => {
  const cash = cashLabel(side);
  return {
    title: `未充当${cash}の充当`,
    fact: `未充当${cash} ${yen(u.amount)}を、この${sideLabel(side)}の未${cash}に充てます。`,
    detail: `対象：${u.unitNumber}\n未充当${cash}：${yen(u.balance)}\nまだ${cash}されていない額：${yen(u.room)}\n充てる額：${yen(u.amount)}`,
    caption:
      side === "receivable"
        ? "いま現金は動きません。すでに受け取っている入金を、この請求に割り当てます。"
        : "いま現金は動きません。すでに払っている出金を、この支払に割り当てます。",
    prompt: "この内容で実行しますか？",
    dateLabel: "充当日 *",
    confirmLabel: "充当する" as const,
    cancelLabel: "キャンセル" as const,
  };
};

export const needsSettlementText = (side: Side, difference: number) =>
  side === "receivable"
    ? `入金済のあとに金額が更新され、追加で受け取る差額が ${yen(difference)}あります。`
    : `出金済のあとに金額が更新され、追加で支払う差額が ${yen(difference)}あります。`;

export const balanceBandCopy = (side: Side, balance: number, amount: number) => ({
  title: `未充当${cashLabel(side)}の充当`,
  text:
    side === "receivable"
      ? `未充当入金が ${yen(balance)}あります。今回の請求へ ${yen(amount)}まで充当できます。`
      : `未決済の支払です。未充当出金が ${yen(balance)}あり、今回の支払へ ${yen(amount)}まで充当できます。`,
  confirmLabel: "充当する" as const,
});

export const cashCardCopy = (side: Side) => ({
  title: `${cashLabel(side)}情報`,
  balanceLabel: `未充当${cashLabel(side)}`,
  applyLabel: "充当" as const,
  newUnit: "保存後にヘッダの登録ボタンから追加できます。",
  empty: "登録はありません",
});

export const cashEntryRowText = (e: { entryDate: DateOnly; amount: number; cancelled: boolean }) => ({
  dateText: formatDateSlash(e.entryDate),
  amountText: `${yen(e.amount)}${e.cancelled ? "（取消済）" : ""}`,
});

/** 登録・充当の誤りの知らせ（題と本文）。入力不足の 3 つと負は入力の補足、サーバーの誤りは確かめ直しの補足 */
export function cashErrorCopy(
  side: Side,
  e: { code: string; message: string },
): { title: string; description: string } {
  const missing = [CASH_MESSAGES.zeroAmount, entryDateRequiredMessage(side), CASH_MESSAGES.allocationDateRequired];
  if (missing.includes(e.message)) return { title: "入力不足", description: `${e.message}\n${INPUT_ERROR_CAPTION}` };
  if (e.message === negativeCashMessage(side) || e.message === CASH_MESSAGES.amountTooLarge)
    return { title: "登録できません", description: `${e.message}\n${INPUT_ERROR_CAPTION}` };
  return { title: "登録できません", description: `${e.message}\n内容を確認して、もう一度操作してください。` };
}

// 入力
const isDate = (s: string) => z.iso.date().safeParse(s).success;
const INT32_MAX = 2147483647;
const amountField = z.custom<number>((v) => typeof v === "number", "金額は数値で入力してください。");

export const PostCashInput = z
  .object({
    unitId: Id,
    side: z.enum(["receivable", "payable"]),
    amount: amountField,
    entryDate: z.string(),
    memo: z.string().optional(),
  })
  // WinUI の検証と同じ順。誤りは 1 つだけ出す（path は []）
  .superRefine((v, ctx) => {
    const message =
      v.amount < 0
        ? negativeCashMessage(v.side)
        : !Number.isInteger(v.amount) || v.amount === 0
          ? CASH_MESSAGES.zeroAmount
          : v.amount > INT32_MAX
            ? CASH_MESSAGES.amountTooLarge
            : !isDate(v.entryDate)
              ? entryDateRequiredMessage(v.side)
              : null;
    if (message) ctx.addIssue({ code: "custom", message, path: [] });
  })
  .transform((v) => ({ ...v, entryDate: v.entryDate as DateOnly, memo: v.memo?.trim() || null }));
export type PostCashInput = z.infer<typeof PostCashInput>;

export const ApplyPartnerBalanceInput = z
  .object({
    unitId: Id,
    side: z.enum(["receivable", "payable"]),
    amount: amountField,
    allocationDate: z.string(),
  })
  .superRefine((v, ctx) => {
    const message =
      !Number.isInteger(v.amount) || v.amount < 1
        ? CASH_MESSAGES.nonPositive
        : !isDate(v.allocationDate)
          ? CASH_MESSAGES.allocationDateRequired
          : null;
    if (message) ctx.addIssue({ code: "custom", message, path: [] });
  })
  .transform((v) => ({ ...v, allocationDate: v.allocationDate as DateOnly }));
export type ApplyPartnerBalanceInput = z.infer<typeof ApplyPartnerBalanceInput>;

/** 金額の欄を送る数にする。カンマ区切り・小数を受け、小数は偶数丸めで整数に（WinUI (int)Math.Round）。読めない（空・全角など）は NaN にして 0 の文言で止める */
export const cashAmountFromField = (text: string): number => {
  const d = tryParseDecimalInput(text);
  return d === null ? NaN : roundHalfEven(d);
};
