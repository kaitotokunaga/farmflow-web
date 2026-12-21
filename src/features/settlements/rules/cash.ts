// 責務: 入金／出金と充当の規則（超過の充当を外す 2 回の計算・FIFO・登録の充当額・出せる条件）と、入力の検証・画面の文言。
//       WinUI 版 SettlementBalanceService（RecalculateUnit・UnallocateExcess・PostCash・ApplyPartnerBalance）と UiCopy と同じ結果。純粋関数だけ
import { z } from "zod";

import { Decimal, formatN0, formatYen as yen } from "@/core/decimal";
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
  /** 入金の額と取消（入金繰越額の判定。F-052） */
  entryAmount: number;
  entryCancelled: boolean;
};
export type FifoSource = { id: string; entryDate: DateOnly; createdAt: string; unallocated: number };
type Kept = { cashEntryId: string; amount: number; allocationDate: DateOnly };

const cmp = <T>(a: T, b: T) => (a < b ? -1 : a > b ? 1 : 0);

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
  // 3b（返金・取消・修正。WinUI SettlementBalanceService の文言）
  alreadyCancelled: "すでに取り消されています。",
  refundNonPositive: "返す金額は0より大きくしてください。",
  refundOverBalance: "未充当の残高を超えて返すことはできません。",
  refundBeforeEntry: "返金日／返還日は、元の入金日／出金日より前にできません。",
} as const;
export const negativeCashMessage = (side: Side) =>
  side === "receivable"
    ? "お金を返す操作は、取引先詳細の返金から行ってください。"
    : "お金を戻してもらう操作は、取引先詳細の返還から行ってください。";
export const entryDateRequiredMessage = (side: Side) => `${cashLabel(side)}日を入力してください。`;
export const refundLabel = (side: Side) => (side === "receivable" ? "返金" : "返還");
export const refundDateRequiredMessage = (side: Side) => `${refundLabel(side)}日を入力してください。`;
export const defaultRefundMemo = (side: Side) => (side === "receivable" ? "未充当入金の返金" : "未充当出金の返還");
/** 入出金の行の種別の語。負は返金／返還（WinUI PAS:237-280） */
export const cashEntryKindLabel = (side: Side, amount: number) => (amount < 0 ? refundLabel(side) : cashLabel(side));
export const registerCashLabel = (side: Side) => `${cashLabel(side)}を登録`;
export const SETTLE_LABEL = "精算する";
export const CASH_BUSY = {
  post: "登録しています…",
  apply: "充てています…",
  replace: "修正しています…",
  cancel: "取り消しています…",
} as const;
export const refundBusy = (side: Side) => `${refundLabel(side)}しています…`;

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
  const missing = [
    CASH_MESSAGES.zeroAmount,
    entryDateRequiredMessage(side),
    CASH_MESSAGES.allocationDateRequired,
    refundDateRequiredMessage(side),
  ];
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

// ---- 3b: 返金・取消・修正 ----

const n0 = (n: number) => formatN0(Decimal.fromInt(n));

/** 1 万の倍数（0 を含む）は「{n}万」、ほかは「{n}円」（WinUI YenPhrase） */
export const yenPhrase = (n: number): string => (n % 10000 === 0 ? `${n0(n / 10000)}万` : `${n0(n)}円`);

export const shortageMessage = (side: Side, newAmount: number, claim: number, refund: number): string =>
  `${cashLabel(side)}${yenPhrase(newAmount)}では${sideLabel(side)}へ${yenPhrase(claim)}・${refundLabel(side)}${yenPhrase(refund)}と記録されていて${yenPhrase(claim + refund - newAmount)}足りません`;

/** 返金の行（負）を正の額へ修正するときの文言（Web で足した。WinUI は通して入金に変える。F-061 (1)） */
export const refundToCashMessage = (side: Side): string =>
  `${refundLabel(side)}は${cashLabel(side)}に変えられません。取り消してから登録し直してください。`;

export const cancelBlockedMessage = (side: Side, refundTotal: number): string =>
  `実際に${side === "receivable" ? "返した" : "戻した"}${refundLabel(side)}${yenPhrase(refundTotal)}が残っているときは、この${cashLabel(side)}を取り消せません。`;

/** 入出金の行の内容（取り消した行）の題 */
export const cashSummaryTitle = (side: Side, amount: number) => `${cashEntryKindLabel(side, amount)}の内容`;

export const cashEditCopy = (side: Side) => {
  const cash = cashLabel(side);
  return {
    title: `${cash}の修正`,
    fact: "金額・日付の打ち間違いを直します。現金を返す操作ではありません。",
    caption: `現金を返すときは${cash}を減らさず、未充当の${refundLabel(side)}を使います。この${cash}自体が無かったときは取り消します。`,
    dateLabel: `${cash}日 *`,
    amountLabel: `${cash}額（円）`,
    memoLabel: "メモ",
    confirmLabel: "修正" as const,
    cancelEntryLabel: `この${cash}を取り消す`,
    cancelLabel: "キャンセル" as const,
    /** 取り消した行の内容のダイアログ */
    closeLabel: "閉じる" as const,
  };
};

/** 関連の返金の確認（WinUI PAD.xaml.cs:470-560）。はいは実行のボタンを消す */
export const relatedRefundCopy = (
  side: Side,
  i: { forCancel: boolean; originalAmount: number; newAmount: number; refundTotal: number; count: number },
) => {
  const cash = cashLabel(side);
  const refund = refundLabel(side);
  const total = n0(i.refundTotal);
  return {
    title: i.forCancel ? `${cash}の取消` : `${cash}の修正`,
    fact: i.forCancel
      ? `この${cash}を取り消します。`
      : `${cash}額を ${n0(i.originalAmount)}円 → ${n0(i.newAmount)}円 に変更します。`,
    detail:
      i.count <= 1
        ? `この${cash}には、${total}円の${refund}記録があります。`
        : `この${cash}には、合計 ${total}円の${refund}記録があります。`,
    heading: `${refund}について`,
    question: `この${total}円は、実際に相手へ返しましたか？`,
    yesLabel: "はい、実際に返した",
    yesCaption: `${refund}記録が残っているため、この${cash}は現在のままでは${i.forCancel ? "取り消せません" : "修正できません"}。先に${refund}を取り消す必要があります。`,
    noLabel: "いいえ、返していない",
    noCaption: i.forCancel
      ? `${refund}記録を取り消したうえで、${cash}を取り消します。`
      : `${refund}記録を取り消したうえで、${cash}を ${n0(i.newAmount)}円 に修正します。`,
    noChoice: "どちらかを選んでください。実際に返しているときは、先に返金／返還を取り消す必要があります。",
    noPicked: "「いいえ」を選んだので、下のボタンで進めます。",
    confirmLabel: i.forCancel ? ("取り消す" as const) : ("修正する" as const),
    cancelLabel: "キャンセル" as const,
  };
};

/** 取消の確認（Web で足す。関連の返金が無いとき）。fact は取り消す行の種別の語 */
export const cancelConfirmCopy = (side: Side, amount: number) => ({
  title: `${cashLabel(side)}の取消`,
  fact: `この${cashEntryKindLabel(side, amount)}を取り消します。`,
  confirmLabel: "取り消す" as const,
  cancelLabel: "キャンセル" as const,
});

export const refundCopy = (side: Side, i: { partnerName: string; balance: number }) => {
  const cash = `未充当${cashLabel(side)}`;
  const refund = refundLabel(side);
  return {
    title: `${cash}の${refund}`,
    fact: `${cash}を現金で${refund}します。`,
    detail: `取引先：${i.partnerName}\n現在の${cash}：${yen(i.balance)}`,
    caption:
      side === "receivable"
        ? "返す額は下で変えられます。返金すると、未充当入金の残高から減ります。"
        : "戻す額は下で変えられます。返還すると、未充当出金の残高から減ります。",
    prompt: "この内容で実行しますか？",
    dateLabel: `${refund}日 *`,
    amountLabel: `${refund}する金額（円）`,
    confirmLabel: refund,
    cancelLabel: "キャンセル" as const,
    empty: `${cash}はありません。`,
  };
};

/** 取り消すと答えたもの以外は残す（WinUI KeptRelatedRefunds） */
export const keptRefunds = <T extends { id: string }>(related: readonly T[], cancelRefundIds: readonly string[]): T[] =>
  related.filter((r) => !cancelRefundIds.includes(r.id));

/** 関連の返金を聞くか。newAmount null = 取消。正の入金で関連が 1 件以上、かつ取消か減額のときだけ（PAD.xaml.cs:461-470） */
export const asksAboutRefunds = (i: { amount: number; newAmount: number | null; relatedCount: number }): boolean =>
  i.amount > 0 && i.relatedCount > 0 && (i.newAmount === null || i.newAmount < i.amount);

export type ReplaceClaim = { id: string; unitId: string; amount: number; allocationDate: DateOnly; createdAt: string };

const byAllocation = (a: ReplaceClaim, b: ReplaceClaim) =>
  cmp(a.allocationDate, b.allocationDate) || cmp(a.createdAt, b.createdAt) || cmp(a.id, b.id);

/** 修正の試算（WinUI の事前の計算）。付け直す額は順に min(充当, 残り)、部屋は見ない。足りなければ文言、足りれば null */
export function replaceShortage(
  side: Side,
  newAmount: number,
  claims: readonly ReplaceClaim[],
  keptRefundTotal: number,
): string | null {
  let remaining = newAmount;
  let reapply = 0;
  for (const c of [...claims].sort(byAllocation)) {
    if (remaining <= 0) break;
    const apply = Math.min(c.amount, remaining);
    reapply += apply;
    remaining -= apply;
  }
  return newAmount - reapply - keptRefundTotal < 0 ? shortageMessage(side, newAmount, reapply, keptRefundTotal) : null;
}

/** 修正の付け直し。充当日 → 充当の作成時刻 → id の順に min(充当, 残り, その請求の残りの部屋)。充当日は元と入金日の遅い方。0 の行は作らない */
export function planReapply(
  claims: readonly ReplaceClaim[],
  newAmount: number,
  entryDate: DateOnly,
  rooms: Readonly<Record<string, number>>,
): { unitId: string; amount: number; allocationDate: DateOnly }[] {
  const left = { ...rooms };
  const out: { unitId: string; amount: number; allocationDate: DateOnly }[] = [];
  let remaining = newAmount;
  for (const c of [...claims].sort(byAllocation)) {
    if (remaining <= 0) break;
    const amount = Math.min(c.amount, remaining, Math.max(0, left[c.unitId] ?? 0));
    if (amount <= 0) continue;
    out.push({ unitId: c.unitId, amount, allocationDate: c.allocationDate < entryDate ? entryDate : c.allocationDate });
    left[c.unitId] = (left[c.unitId] ?? 0) - amount;
    remaining -= amount;
  }
  return out;
}

export type BreakdownRow =
  | { kind: "entry"; label: string; amount: number; date: DateOnly }
  | { kind: "claim"; label: string; unitNumber: string; amount: number; date: DateOnly }
  | { kind: "refund"; label: string; amount: number; date: DateOnly }
  | { kind: "unallocated"; amount: number };

/** 入出金の内訳の行（WinUI DescribeCashEntry）。未充当は取消済・負なら 0、ほかは 額 − 充当 − 返金（UnallocatedOf）。取り消した入金でも生きている充当だけで出す */
export function cashEntryBreakdownRows(
  e: { side: Side; amount: number; entryDate: DateOnly; cancelled: boolean },
  claims: readonly { unitNumber: string; amount: number; allocationDate: DateOnly }[],
  refunds: readonly { amount: number; refundDate: DateOnly }[],
): BreakdownRow[] {
  const used = claims.reduce((a, c) => a + c.amount, 0) + refunds.reduce((a, r) => a + r.amount, 0);
  return [
    { kind: "entry", label: cashEntryKindLabel(e.side, e.amount), amount: e.amount, date: e.entryDate },
    ...claims.map((c): BreakdownRow => ({
      kind: "claim",
      label: sideLabel(e.side),
      unitNumber: c.unitNumber,
      amount: c.amount,
      date: c.allocationDate,
    })),
    ...refunds.map((r): BreakdownRow => ({
      kind: "refund",
      label: refundLabel(e.side),
      amount: r.amount,
      date: r.refundDate,
    })),
    { kind: "unallocated", amount: !e.cancelled && e.amount > 0 ? Math.max(0, e.amount - used) : 0 },
  ];
}

/** 内訳の文（WinUI FormatCashEntryBreakdown。ダイアログの本文） */
export function cashEntryBreakdownLines(side: Side, rows: readonly BreakdownRow[]): string[] {
  const entry = rows.find((r) => r.kind === "entry");
  const claims = rows.filter((r) => r.kind === "claim");
  const refunds = rows.filter((r) => r.kind === "refund");
  const unallocated = rows.find((r) => r.kind === "unallocated");
  const lines: string[] = [];
  if (entry) lines.push(`${entry.label} ${yen(entry.amount)}　${formatDateSlash(entry.date)}`);
  const claimLabel = sideLabel(side);
  if (claims.length > 0) {
    lines.push(`充当（${claimLabel}）`);
    for (const c of claims) lines.push(`  ${c.unitNumber}  ${yen(c.amount)}  ${formatDateSlash(c.date)}`);
  } else lines.push(`充当（${claimLabel}） なし`);
  if (refunds.length > 0) {
    lines.push(refundLabel(side));
    for (const r of refunds) lines.push(`  ${yen(r.amount)}  ${formatDateSlash(r.date)}`);
  } else lines.push(`${refundLabel(side)} なし`);
  lines.push(`未充当  ${yen(unallocated?.amount ?? 0)}`);
  return lines;
}

// 3b の入力（誤りは 1 つだけ。path は []）
export const RefundPartnerBalanceInput = z
  .object({
    partnerId: Id,
    side: z.enum(["receivable", "payable"]),
    amount: amountField,
    refundDate: z.string(),
    memo: z.string().optional(),
  })
  .superRefine((v, ctx) => {
    const message = !isDate(v.refundDate)
      ? refundDateRequiredMessage(v.side)
      : !Number.isInteger(v.amount) || v.amount < 1
        ? CASH_MESSAGES.refundNonPositive
        : v.amount > INT32_MAX
          ? CASH_MESSAGES.amountTooLarge
          : null;
    if (message) ctx.addIssue({ code: "custom", message, path: [] });
  })
  .transform((v) => ({ ...v, refundDate: v.refundDate as DateOnly, memo: v.memo?.trim() || null }));
export type RefundPartnerBalanceInput = z.infer<typeof RefundPartnerBalanceInput>;

/** 画面が見た 生きている充当の先と関連の返金（seen*）。server はそれに無いものが増えていたら衝突で止める（開いた後の充当・返金を黙って外さない） */
const seenFields = { seenUnitIds: z.array(Id), seenRefundIds: z.array(Id) };

/** 内訳から seen* を作る（画面が開いた時点のもの） */
export const cashEntrySeen = (d: {
  claims: readonly { unitId: string }[];
  related: readonly { id: string }[];
}): { seenUnitIds: string[]; seenRefundIds: string[] } => ({
  seenUnitIds: [...new Set(d.claims.map((c) => c.unitId))],
  seenRefundIds: d.related.map((r) => r.id),
});

export const CancelCashEntryInput = z.object({ entryId: Id, cancelRefundIds: z.array(Id), ...seenFields });
export type CancelCashEntryInput = z.infer<typeof CancelCashEntryInput>;

export const ReplaceCashEntryInput = z
  .object({
    entryId: Id,
    side: z.enum(["receivable", "payable"]),
    amount: amountField,
    entryDate: z.string(),
    memo: z.string().optional(),
    cancelRefundIds: z.array(Id),
    ...seenFields,
  })
  .superRefine((v, ctx) => {
    const message = !isDate(v.entryDate)
      ? entryDateRequiredMessage(v.side)
      : !Number.isInteger(v.amount) || v.amount === 0
        ? CASH_MESSAGES.zeroAmount
        : Math.abs(v.amount) > INT32_MAX
          ? CASH_MESSAGES.amountTooLarge
          : null;
    if (message) ctx.addIssue({ code: "custom", message, path: [] });
  })
  .transform((v) => ({ ...v, entryDate: v.entryDate as DateOnly, memo: v.memo?.trim() || null }));
export type ReplaceCashEntryInput = z.infer<typeof ReplaceCashEntryInput>;
