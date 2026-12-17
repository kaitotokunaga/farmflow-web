// 責務: 精算（取引先の請求／支払をまとめて相殺 → 入金／出金 → 前からの未充当の充当）の規則と、入力の検証・画面の文言。
//       相殺の組と現金の割り振りは画面の見込みとサーバーの実行で同じ関数を使う（設計 §4.12・§5.2、仮決定 43〜50）。純粋関数だけ
import { z } from "zod";

import { formatYen as yen } from "@/core/decimal";
import { Version } from "@/core/decimal-text";
import { Id } from "@/core/id";
import type { Overpay } from "@/core/overpay";
import type { DateOnly } from "@/core/primitives";

import { compareCarryoverSources } from "./carryover";
import { CASH_MESSAGES, planFifo, type FifoSource } from "./cash";
import type { Side } from "./settlement-close";
import { cashLabel } from "./settlement-input";
import { WEIGHT_UNCONFIRMED } from "./settlement-text";

/** room = 相殺に回せる額（残額。0 以上） */
export type SettleUnit = { id: string; issueDate: DateOnly; unitNumber: string; room: number };

/** 請求の古い順 × 支払の古い順（発行日 → 番号）に余地の min。既に結んでいる組と額 0 の組は返さない（仮決定 45・50） */
export function planSettlementOffsets(i: {
  receivables: readonly SettleUnit[];
  payables: readonly SettleUnit[];
  linked: readonly { receivableId: string; payableId: string }[];
}): { receivableId: string; payableId: string; amount: number }[] {
  const linked = new Set(i.linked.map((l) => `${l.receivableId}:${l.payableId}`));
  const payRoom = new Map(i.payables.map((p) => [p.id, p.room]));
  const payables = [...i.payables].sort(compareCarryoverSources);
  const out: { receivableId: string; payableId: string; amount: number }[] = [];
  for (const r of [...i.receivables].sort(compareCarryoverSources)) {
    let room = r.room;
    for (const p of payables) {
      const amount = Math.min(room, payRoom.get(p.id)!);
      if (amount <= 0 || linked.has(`${r.id}:${p.id}`)) continue;
      out.push({ receivableId: r.id, payableId: p.id, amount });
      room -= amount;
      payRoom.set(p.id, payRoom.get(p.id)! - amount);
    }
  }
  return out;
}

/** 今回の入金の行を指す仮の id（サーバーが作った行の id に置き換える） */
export const NEW_CASH_ENTRY = "new";

/** 今回の入金の作成時刻の代わり。どの ISO の時刻より大きい文字なので、planFifo の並びで同じ入金日の最後になる */
const LAST_CREATED_AT = "\uffff";

/**
 * 現金の割り振り。差額 > 0 の最も古い 1 件へ今回の入金を直接充て（仮決定 48）、余りを今回の入金の原資として足して、
 * 次の件から入金日以前の原資を planFifo の順で取る（仮決定 43・47）。上限 = 取引先の未充当 + 余り（計画で決めたこと 5）
 */
export function planSettlementCash(i: {
  units: readonly { id: string; issueDate: DateOnly; unitNumber: string; difference: number }[];
  amount: number;
  entryDate: DateOnly;
  sources: readonly FifoSource[];
  balance: number;
}): {
  direct: { unitId: string; amount: number } | null;
  applied: { unitId: string; allocations: { cashEntryId: string; amount: number }[] }[];
  rest: number;
} {
  const [first, ...next] = i.units.filter((u) => u.difference > 0).sort(compareCarryoverSources);
  if (!first) return { direct: null, applied: [], rest: i.amount };
  const direct = { unitId: first.id, amount: Math.min(i.amount, first.difference) };
  const extra = i.amount - direct.amount;
  const pool = [
    ...i.sources,
    { id: NEW_CASH_ENTRY, entryDate: i.entryDate, createdAt: LAST_CREATED_AT, unallocated: extra },
  ];
  let cap = i.balance + extra;
  const applied: { unitId: string; allocations: { cashEntryId: string; amount: number }[] }[] = [];
  for (const u of next) {
    const { allocations } = planFifo(pool, Math.min(u.difference, cap), i.entryDate);
    if (allocations.length === 0) continue;
    for (const a of allocations) {
      const s = pool.findIndex((p) => p.id === a.cashEntryId);
      pool[s] = { ...pool[s], unallocated: pool[s].unallocated - a.amount };
      cap -= a.amount;
    }
    applied.push({ unitId: u.id, allocations });
  }
  return { direct, applied, rest: pool.find((p) => p.id === NEW_CASH_ENTRY)!.unallocated };
}

type ConfirmUnit = { id: string; issueDate: DateOnly; unitNumber: string; difference: number };

/** 確認の行: 新しい相殺の組と、入金／出金の割り振り（相殺の見込みを引いた差額で。前からの未充当を使う分を添える） */
export function planSettlementConfirm(i: {
  receivables: readonly ConfirmUnit[];
  payables: readonly ConfirmUnit[];
  offsets: ReturnType<typeof planSettlementOffsets>;
  cashSide: Side | null;
  amount: number;
  entryDate: DateOnly;
  sources: Record<Side, { sources: readonly FifoSource[]; balance: number }>;
}): {
  offsets: { receivableNumber: string; payableNumber: string; amount: number }[];
  cash: { unitNumber: string; amount: number; fromBalance: number }[];
} {
  const numberOf = (id: string) => [...i.receivables, ...i.payables].find((u) => u.id === id)!.unitNumber;
  const sum = (ns: readonly number[]) => ns.reduce((s, n) => s + n, 0);
  const offsets = i.offsets.map((o) => ({
    receivableNumber: numberOf(o.receivableId),
    payableNumber: numberOf(o.payableId),
    amount: o.amount,
  }));
  if (!i.cashSide || i.amount === 0) return { offsets, cash: [] };
  const offsetOn = (id: string) =>
    sum(i.offsets.filter((o) => o.receivableId === id || o.payableId === id).map((o) => o.amount));
  const plan = planSettlementCash({
    units: (i.cashSide === "receivable" ? i.receivables : i.payables).map((u) => ({
      ...u,
      difference: Math.max(0, u.difference) - offsetOn(u.id),
    })),
    amount: i.amount,
    entryDate: i.entryDate,
    ...i.sources[i.cashSide],
  });
  const cash = [
    ...(plan.direct ? [{ unitId: plan.direct.unitId, amount: plan.direct.amount, fromBalance: 0 }] : []),
    ...plan.applied.map((a) => ({
      unitId: a.unitId,
      amount: sum(a.allocations.map((x) => x.amount)),
      fromBalance: sum(a.allocations.filter((x) => x.cashEntryId !== NEW_CASH_ENTRY).map((x) => x.amount)),
    })),
  ].map(({ unitId, ...r }) => ({ unitNumber: numberOf(unitId), ...r }));
  return { offsets, cash };
}

/** 画面の見込み（列の差額から）。現金の側は 残りの請求 − 残りの支払 の符号（計画で決めたこと 4） */
export function previewSettlement(i: Parameters<typeof planSettlementOffsets>[0]): {
  offsets: ReturnType<typeof planSettlementOffsets>;
  remaining: { receivable: number; payable: number };
  cashSide: Side | null;
  defaultAmount: number;
} {
  const offsets = planSettlementOffsets(i);
  const offsetTotal = offsets.reduce((s, o) => s + o.amount, 0);
  const sum = (us: readonly SettleUnit[]) => us.reduce((s, u) => s + u.room, 0) - offsetTotal;
  const remaining = { receivable: sum(i.receivables), payable: sum(i.payables) };
  const net = remaining.receivable - remaining.payable;
  return {
    offsets,
    remaining,
    cashSide: net > 0 ? "receivable" : net < 0 ? "payable" : null,
    defaultAmount: Math.abs(net),
  };
}

// 入力（額の内訳は送らない。サーバーが実行のときに計算し直す。仮決定 52）
const INT32_MAX = 2147483647;
const isDate = (s: string) => z.iso.date().safeParse(s).success;
const AMOUNT_MESSAGE = "金額は0以上で入力してください。";
const picked = z.array(z.object({ id: Id, version: Version }));

export const SettlePartnerInput = z
  .object({
    partnerId: Id,
    receivables: picked,
    payables: picked,
    // 欄の読めない値（NaN）も額の文言で止める
    amount: z.custom<number>((v) => typeof v === "number", AMOUNT_MESSAGE),
    cashSide: z.enum(["receivable", "payable"]).nullable(),
    entryDate: z.string(),
    memo: z.string().nullable(),
  })
  // 誤りは 1 つだけ出す（path は []）
  .superRefine((v, ctx) => {
    const ids = [...v.receivables, ...v.payables].map((u) => u.id);
    const message =
      ids.length === 0
        ? "精算する請求／支払を選んでください。"
        : new Set(ids).size !== ids.length
          ? "同じ請求／支払が 2 回選ばれています。"
          : !Number.isInteger(v.amount) || v.amount < 0
            ? AMOUNT_MESSAGE
            : v.amount > INT32_MAX
              ? CASH_MESSAGES.amountTooLarge
              : v.amount > 0 && v.cashSide === null
                ? "入金か出金かが決まっていません。"
                : !isDate(v.entryDate)
                  ? "日付を入力してください。"
                  : null;
    if (message) ctx.addIssue({ code: "custom", message, path: [] });
  })
  .transform((v) => ({ ...v, entryDate: v.entryDate as DateOnly, memo: v.memo?.trim() || null }));
export type SettlePartnerInput = z.infer<typeof SettlePartnerInput>;

export type SettleResult = {
  offsetCount: number;
  offsetTotal: number;
  cash: { side: Side; amount: number; appliedTotal: number } | null;
  overpay: Overpay | null;
};

// 文言（Web だけ。WinUI に精算の画面は無い。仮決定 49・計画で決めたこと 15）
export const SETTLE_COPY = {
  title: "精算",
  columns: { partner: "取引先", receive: "もらう", pay: "払う", net: "差引", oldestUnpaid: "最古の未決済" },
  headings: { receivable: "未入金の請求", payable: "未出金の支払" },
  unconfirmedReason: `${WEIGHT_UNCONFIRMED}のため選べません。`,
  nothing: "精算する内容がありません。",
  dateLabel: "日付",
  memoLabel: "メモ",
  confirmTitle: "精算の確認",
  cancelLabel: "キャンセル",
  busy: "精算しています…",
  doneTitle: "精算完了",
  failTitle: "精算できません",
  empty: "未決済の請求・支払はありません。",
} as const;

export const noRemainingMessage = (side: Side): string => `${cashLabel(side)}する残額がありません。`;

export const settlePreviewText = (p: { offsetTotal: number; remaining: number; cashSide: Side | null }): string =>
  `相殺 ${yen(p.offsetTotal)} → 残り ${yen(p.remaining)}${p.cashSide === null ? "" : p.cashSide === "receivable" ? "（受取）" : "（支払）"}`;

export const settleOffsetRowText = (r: { receivableNumber: string; payableNumber: string; amount: number }): string =>
  `${r.receivableNumber} × ${r.payableNumber}  ${yen(r.amount)}`;

export const settleCashRowText = (side: Side, r: { unitNumber: string; amount: number; fromBalance: number }): string =>
  `${r.unitNumber} に${cashLabel(side)} ${yen(r.amount)}${r.fromBalance > 0 ? `（うち前からの未充当 ${yen(r.fromBalance)}）` : ""}`;

/** 相殺 0 件・現金なし（「。」だけ）にはならない: その入力はサーバーが rule_violation で止める（仮決定 49） */
export const settleDoneText = (r: SettleResult): string =>
  [
    r.offsetCount > 0 ? `相殺 ${r.offsetCount} 件（${yen(r.offsetTotal)}）` : null,
    r.cash ? `${cashLabel(r.cash.side)} ${yen(r.cash.amount)}` : null,
  ]
    .filter((s) => s !== null)
    .join("、") + "。";

export const parseSettleQuery = (
  query: Record<string, string | string[] | undefined>,
): { partnerId: string | null } => {
  const p = Id.safeParse(query.partner);
  return { partnerId: p.success ? p.data : null };
};
