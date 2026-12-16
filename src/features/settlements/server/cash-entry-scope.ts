// 責務: 入金／出金から始まる取消・修正のロック（設計 §5.4）。取消・修正は必ずここを通す。
//       ① ロックせずに充当先と関連の返金を読む → ② 充当先（から相殺でつながる成分）を lockSettlementScope でロック
//       → ③ 入金・関連の返金・成分に充当を持つ入金を 1 つの文で ID 昇順にロック → ④ 読み直す。
//       取消済は「すでに取り消されています。」、①に無い充当先・関連の返金が増えていれば衝突。画面が見ていない（seen* に無い）生きている充当の先・関連の返金があっても衝突
//       （画面を開いた後の充当・返金を黙って外さない・聞いていない返金で止めない）。充当・返金充当の行は呼び手が④の後に読む
import "server-only";

import { and, asc, eq, inArray, isNull, or } from "drizzle-orm";

import type { DateOnly } from "@/core/primitives";
import type { Db } from "@/platform/db/client";
import { cashAllocations, cashEntries, cashRefundAllocations, settlementUnits } from "@/platform/db/schema";
import { BusinessError, conflict, notFound } from "@/platform/errors";
import { CANCEL_MARK } from "@/platform/tx/cancel-mark";

import { CASH_MESSAGES } from "../rules/cash";
import type { Side } from "../rules/settlement-close";

import { sortableTime } from "./cash-state";
import { lockSettlementScope, type SettlementScope } from "./settlement-scope";

export type CashEntryScope = {
  entry: { id: string; side: Side; partnerId: string; amount: number; entryDate: DateOnly; memo: string | null };
  /** 関連の返金: この入金を原資とする取り消していない返金充当の先の、取り消していない負の入金（入金日 → 作成時刻 → id） */
  related: { id: string; amount: number; entryDate: DateOnly }[];
  /** 充当先: この入金と関連の返金の充当（取り消したものも。WinUI AllocatedUnitIds）の先の、削除していない請求／支払（ID 昇順） */
  unitIds: string[];
  /** ②でロックした請求／支払（充当先から相殺でつながる成分） */
  scope: SettlementScope;
};

/** 関連の返金: この入金を原資とする取り消していない返金充当の先の、取り消していない負の入金（入金日 → 作成時刻 → id） */
export function readRelatedRefunds(tx: Db, entryId: string) {
  return tx
    .selectDistinct({
      id: cashEntries.id,
      amount: cashEntries.amount,
      entryDate: cashEntries.entryDate,
      createdAt: sortableTime(cashEntries.createdAt),
    })
    .from(cashRefundAllocations)
    .innerJoin(cashEntries, eq(cashEntries.id, cashRefundAllocations.refundEntryId))
    .where(
      and(
        eq(cashRefundAllocations.sourceEntryId, entryId),
        eq(cashRefundAllocations.cancelled, false),
        eq(cashEntries.cancelled, false),
      ),
    )
    .orderBy(asc(cashEntries.entryDate), asc(sortableTime(cashEntries.createdAt)), asc(cashEntries.id));
}

async function readScope(tx: Db, entryId: string) {
  const [entry] = await tx
    .select({
      id: cashEntries.id,
      side: cashEntries.side,
      partnerId: cashEntries.partnerId,
      amount: cashEntries.amount,
      entryDate: cashEntries.entryDate,
      memo: cashEntries.memo,
      cancelled: cashEntries.cancelled,
    })
    .from(cashEntries)
    .where(eq(cashEntries.id, entryId));
  if (!entry) return null;
  const related = await readRelatedRefunds(tx, entryId);
  const unitIds = (
    await tx
      .selectDistinct({ id: settlementUnits.id })
      .from(cashAllocations)
      .innerJoin(settlementUnits, eq(settlementUnits.id, cashAllocations.settlementUnitId))
      .where(
        and(
          inArray(cashAllocations.cashEntryId, [entryId, ...related.map((r) => r.id)]),
          isNull(settlementUnits.voidedAt),
        ),
      )
      .orderBy(asc(settlementUnits.id))
  ).map((u) => u.id);
  return { entry, related: related.map(({ id, amount, entryDate }) => ({ id, amount, entryDate })), unitIds };
}

/** 入金／出金の行と、その請求充当・返金充当（原資側・返金側の両方）を取消マーク。lockCashEntryScope の④の後に呼ぶ（前に読んだ充当の id では取り消さない） */
export async function cancelCashRows(tx: Db, ids: string[]): Promise<void> {
  await tx
    .update(cashAllocations)
    .set(CANCEL_MARK)
    .where(and(inArray(cashAllocations.cashEntryId, ids), eq(cashAllocations.cancelled, false)));
  await tx
    .update(cashRefundAllocations)
    .set(CANCEL_MARK)
    .where(
      and(
        or(inArray(cashRefundAllocations.sourceEntryId, ids), inArray(cashRefundAllocations.refundEntryId, ids)),
        eq(cashRefundAllocations.cancelled, false),
      ),
    );
  await tx
    .update(cashEntries)
    .set(CANCEL_MARK)
    .where(and(inArray(cashEntries.id, ids), eq(cashEntries.cancelled, false)));
}

/** 画面が開いたときに見たもの（CancelCashEntryInput・ReplaceCashEntryInput の seen*） */
export type CashEntrySeen = { seenUnitIds: readonly string[]; seenRefundIds: readonly string[] };

export async function lockCashEntryScope(tx: Db, entryId: string, seen: CashEntrySeen): Promise<CashEntryScope> {
  const first = await readScope(tx, entryId);
  if (!first) throw notFound();
  // 充当先が 0 件でも呼ぶ（このトランザクションで請求／支払の段のロックは 1 回だけ）
  const scope = await lockSettlementScope(tx, first.unitIds);
  // ③ 入金と関連の返金に、成分に生きている充当を持つ入金を足して 1 つの文で ID 昇順に取る（後の lockAllocatedEntries が小さい ID を後から取らないように）。
  //    成分は②でロック済みなので、この集合は後から増えない
  const own = inArray(cashEntries.id, [entryId, ...first.related.map((r) => r.id)]);
  await tx
    .select({ id: cashEntries.id })
    .from(cashEntries)
    .where(
      scope.unitIds.length === 0
        ? own
        : or(
            own,
            inArray(
              cashEntries.id,
              tx
                .select({ id: cashAllocations.cashEntryId })
                .from(cashAllocations)
                .where(
                  and(
                    inArray(cashAllocations.settlementUnitId, [...scope.unitIds]),
                    eq(cashAllocations.cancelled, false),
                  ),
                ),
            ),
          ),
    )
    .orderBy(asc(cashEntries.id))
    .for("update");

  const now = await readScope(tx, entryId);
  if (!now) throw notFound();
  if (now.entry.cancelled) throw new BusinessError("rule_violation", CASH_MESSAGES.alreadyCancelled);
  // ①の後に取り消された返金は落ちるだけ。増えたもの（ロックしていない請求／支払・返金）は衝突
  const knownRelated = new Set(first.related.map((r) => r.id));
  if (now.unitIds.some((id) => !first.unitIds.includes(id)) || now.related.some((r) => !knownRelated.has(r.id)))
    throw conflict();
  // 画面が見ていないものが増えていれば衝突（減っているだけなら通す）
  const liveUnitIds = (
    await tx
      .selectDistinct({ id: cashAllocations.settlementUnitId })
      .from(cashAllocations)
      .where(and(eq(cashAllocations.cashEntryId, entryId), eq(cashAllocations.cancelled, false)))
  ).map((u) => u.id);
  if (
    liveUnitIds.some((id) => !seen.seenUnitIds.includes(id)) ||
    now.related.some((r) => !seen.seenRefundIds.includes(r.id))
  )
    throw conflict();
  const { id, side, partnerId, amount, entryDate, memo } = now.entry;
  return { entry: { id, side, partnerId, amount, entryDate, memo }, related: now.related, unitIds: now.unitIds, scope };
}
