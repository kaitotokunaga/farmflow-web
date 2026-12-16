// 責務: 相殺の規則（相殺上限・相殺可能額・再充当・選択の計画）と文言。WinUI 版 SettlementBalanceService（ComputeOffsetCapacity・RebalanceOffsets）・
//       SettlementUnitDetailPage の相殺の選択・UiCopy と同じ結果。相殺の選択・取消の入力の検証も。純粋関数だけ
import { z } from "zod";

import { formatYen } from "@/core/decimal";
import { Version } from "@/core/decimal-text";
import { Id } from "@/core/id";
import type { DateOnly } from "@/core/primitives";

import type { Side } from "./settlement-close";
import { sideLabel } from "./settlement-input";

/** 相殺上限 = max(0, 清算額 + 繰越 − 充当累計）。繰越は受入 − 払出 */
export const offsetCapacity = (i: { clearingAmount: number; carryover: number; allocatedTotal: number }): number =>
  Math.max(0, i.clearingAmount + i.carryover - i.allocatedTotal);

/** 相手 `excludeCounterpartId` と結んでいない相殺を引いた余地（0 で切る） */
export const offsetRoom = (i: {
  capacity: number;
  offsets: readonly { counterpartId: string; amount: number }[];
  excludeCounterpartId?: string;
}): number =>
  Math.max(
    0,
    i.capacity -
      i.offsets.filter((o) => o.counterpartId !== i.excludeCounterpartId).reduce((sum, o) => sum + o.amount, 0),
  );

export type OffsetLink = { id: string; receivableId: string; payableId: string; amount: number; date: DateOnly };

/** 戻りの並びは入力の並び。巡の数も返す（性質テスト用） */
export function rebalanceOffsetsWithRounds(i: {
  capacity: ReadonlyMap<string, number>;
  offsets: readonly OffsetLink[];
}): { changes: { id: string; next: number }[]; rounds: number } {
  const order = [...i.offsets].sort((a, b) =>
    a.date < b.date ? -1 : a.date > b.date ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0,
  );
  const current = new Map(i.offsets.map((o) => [o.id, o.amount]));
  const sumOf = (unitId: string, exceptId: string) =>
    order.reduce(
      (sum, o) =>
        o.id !== exceptId && (o.receivableId === unitId || o.payableId === unitId) ? sum + current.get(o.id)! : sum,
      0,
    );
  const room = (unitId: string, exceptId: string) =>
    Math.max(0, (i.capacity.get(unitId) ?? 0) - sumOf(unitId, exceptId));

  let rounds = 0;
  for (let round = 0; round < i.offsets.length + 1; round++) {
    let changed = false;
    for (const o of order) {
      const next = Math.min(room(o.receivableId, o.id), room(o.payableId, o.id));
      if (next !== current.get(o.id)) {
        current.set(o.id, next);
        changed = true;
      }
    }
    if (!changed) break;
    rounds++;
  }
  return {
    changes: i.offsets
      .filter((o) => current.get(o.id) !== o.amount)
      .map((o) => ({ id: o.id, next: current.get(o.id)! })),
    rounds,
  };
}

/** 成分を (日付, id) の順に 1 件ずつ「取れるだけ」に揃える。変わった相殺だけ返す。0 になっても消さない */
export const rebalanceOffsets = (i: {
  capacity: ReadonlyMap<string, number>;
  offsets: readonly OffsetLink[];
}): { id: string; next: number }[] => rebalanceOffsetsWithRounds(i).changes;

/** 選んだ順に 額 = min(残り, room)。0 の行も返す（飛ばすかは呼び手） */
export function planOffsetSelection(i: {
  ownRoom: number;
  picked: readonly { unitId: string; room: number }[];
}): { unitId: string; amount: number }[] {
  let rest = i.ownRoom;
  return i.picked.map((p) => {
    const amount = Math.max(0, Math.min(rest, p.room));
    rest -= amount;
    return { unitId: p.unitId, amount };
  });
}

/** 選択のダイアログの「相殺額合計」「相殺後の残枠」（画面の見込み。実行のときはサーバーが計算し直す） */
export function offsetSelectionTotals(i: Parameters<typeof planOffsetSelection>[0]): {
  total: number;
  remaining: number;
} {
  const total = planOffsetSelection(i).reduce((sum, p) => sum + p.amount, 0);
  return { total, remaining: i.ownRoom - total };
}

// 文言（WinUI の写し。UiCopy.cs・SettlementUnitDetailPage）
const otherSide = (side: Side): Side => (side === "receivable" ? "payable" : "receivable");

export const OFFSET_COPY = {
  dialogTitle: "相殺の選択",
  memoLabel: "メモ（全相殺共通）",
  register: "登録",
  update: "更新",
  cancel: "キャンセル",
  busy: "保存しています…",
  failTitle: "保存に失敗しました",
  noOwnRoom: "いま相殺に回せる額がないため、相殺できません。",
  zeroTitle: "相殺できません",
  zeroMessage: "相殺額は0より大きい必要があります。",
  newHint: "保存後に「選択」から登録できます。",
  cardTitle: "相殺情報",
  select: "選択",
  detailTitle: "相殺内容",
  offsetAmount: "相殺額",
  memoNone: "—",
  noEntries: "登録はありません",
  cancelButton: "取り消す",
  // Web 版のみ（清算重量未確定の相手は選べない。サーバーも衝突で止める）
  weightUnconfirmed: "清算重量未確定のため選べません。",
  afterSave: "保存してから相殺を変えられます",
  openCounterpart: "相手の詳細を開く",
  weightUnconfirmedLinked: "清算重量未確定のため選べません。［更新］するとこの相殺は取り消されます。",
} as const;

/** カードの行の相手の詳細（請求は /invoices、支払は /payments） */
export const counterpartDetailHref = (side: Side, counterpartId: string): string =>
  `${otherSide(side) === "receivable" ? "/invoices" : "/payments"}/${counterpartId}`;

export const offsetDialogCopy = (side: Side) => ({
  ...OFFSET_COPY,
  noCounterpart: `相殺可能な${sideLabel(otherSide(side))}がありません。`,
  total: (n: number) => `相殺額合計：${formatYen(n)}`,
  remaining: (n: number) => `相殺後の残枠：${formatYen(n)}`,
});

export const offsetHeaderText = (clearingAmount: number, ownRoom: number): string =>
  `清算額：${formatYen(clearingAmount)}　／　いま相殺に回せる額：${formatYen(ownRoom)}`;

export const offsetRowText = (i: { unitNumber: string; name: string; room: number }): string =>
  `${i.unitNumber}  ${i.name}（いま相殺に回せる額 ${formatYen(i.room)}）`;

export const offsetDetailLines = (
  side: Side,
  i: { counterpartTargetBefore: number; amount: number; ownClearingAmount: number },
): { label: string; value: string }[] => {
  const other = sideLabel(otherSide(side));
  const own = sideLabel(side);
  const yen = formatYen;
  return [
    { label: `相手の${other}対象額（相殺前）`, value: yen(i.counterpartTargetBefore) },
    { label: OFFSET_COPY.offsetAmount, value: yen(i.amount) },
    { label: `相殺後の相手${other}対象額`, value: yen(i.counterpartTargetBefore - i.amount) },
    { label: `相殺後の${own}対象額`, value: yen(i.ownClearingAmount - i.amount) },
  ];
};

export const cancelOffsetCopy = {
  title: "相殺の取消",
  fact: "この相殺を取り消します。",
  caption: "請求と支払の相殺が無くなります。入金や出金の記録はそのままです。",
  prompt: "この内容で取り消しますか？",
  busy: "削除しています…",
  failTitle: "削除できません",
} as const;

/** 選択・取消の失敗のトースト（入出金の cashErrorCopy と同じ形）。全部 0 だけは WinUI の「相殺できません」 */
export function offsetErrorCopy(
  kind: "select" | "cancel",
  e: { message: string },
): { title: string; description: string } {
  if (kind === "select" && e.message === OFFSET_COPY.zeroMessage)
    return { title: OFFSET_COPY.zeroTitle, description: e.message };
  const title = kind === "select" ? OFFSET_COPY.failTitle : cancelOffsetCopy.failTitle;
  return { title, description: `${e.message}\n内容を確認して、もう一度操作してください。` };
}

export const EXCESS_OFFSET_WARNING = {
  fact: "相殺に回している額が、いま相殺できる額を超えています。",
  caption: "超えた分の相殺は自動で減り、相殺の相手も合わせて再計算されます。",
  prompt: "この内容で続行しますか？",
} as const;

// 入力（相手の額・自分の余地は送らない。サーバーが実行のときに計算し直す。設計 §2.3）
const sideField = z.enum(["receivable", "payable"]);

/** picked は選んだ順（空 = 全部取消）。seenOffsetIds は選択を開いたときの自分の取り消していない相殺（§5.6） */
export const SelectOffsetsInput = z.object({
  unitId: Id,
  side: sideField,
  version: Version,
  picked: z.array(Id).refine((ids) => new Set(ids).size === ids.length, "同じ相手が 2 回選ばれています"),
  memo: z
    .string()
    .nullable()
    .transform((s) => s?.trim() || null),
  seenOffsetIds: z.array(Id),
});
export type SelectOffsetsInput = z.infer<typeof SelectOffsetsInput>;

/** unitId は取り消す画面の請求／支払（その version を確かめる） */
export const CancelOffsetInput = z.object({ offsetId: Id, unitId: Id, side: sideField, version: Version });
export type CancelOffsetInput = z.infer<typeof CancelOffsetInput>;
