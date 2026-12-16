// 責務: 相殺の選択（設計 §4.2・§5.4・§5.6。WinUI SettlementUnitDetailPage の相殺の選択と SBS ApplyOffsetSelections）。
//       選んだ順に 額 = min(残り, 相手の余地) を実行のときの値で決め、選ばれない今の相手の相殺は取消マーク、残す相手は世代、新しい相手は相殺と世代 1。
//       自分の version は確かめるだけで、上げるのは額が変わったとき（rebalanceAndWrite。仮決定 24）
import "server-only";

import { and, eq, inArray } from "drizzle-orm";

import type { DateOnly } from "@/core/primitives";
import { getDb, type Db } from "@/platform/db/client";
import { offsetGenerations, offsets, settlementUnits } from "@/platform/db/schema";
import { BusinessError, conflict, notFound } from "@/platform/errors";
import { CANCEL_MARK } from "@/platform/tx/cancel-mark";
import { runInTransaction } from "@/platform/tx/run-in-transaction";

import { OFFSET_COPY, offsetRoom, planOffsetSelection, type SelectOffsetsInput } from "../rules/offsets";
import { payableWeightBlocked } from "../rules/settlement-input";

import { hasUnconfirmedLine } from "./cash-state";
import { offsetCapacities, readLiveCarryovers, readLiveOffsets, rebalanceAndWrite } from "./rebalance";
import { lockSettlementScope } from "./settlement-scope";

const counterpartOf = (o: { receivableUnitId: string; payableUnitId: string }, unitId: string) =>
  o.receivableUnitId === unitId ? o.payableUnitId : o.receivableUnitId;

export async function selectOffsets(
  userId: string,
  input: SelectOffsetsInput,
  today: DateOnly,
  db: Db = getDb(),
): Promise<{ version: number }> {
  return runInTransaction(db, userId, async (tx) => {
    // 種は先に全部集める（1 トランザクション 1 回）。ロックの前に読んだ相殺は種にだけ使う
    const current = (await readLiveOffsets(tx, [input.unitId])).map((o) => counterpartOf(o, input.unitId));
    const scope = await lockSettlementScope(tx, [input.unitId, ...input.picked, ...current]);

    const units = await tx
      .select({
        id: settlementUnits.id,
        side: settlementUnits.side,
        partnerId: settlementUnits.partnerId,
        voidedAt: settlementUnits.voidedAt,
        version: settlementUnits.version,
        clearingAmount: settlementUnits.clearingAmount,
      })
      .from(settlementUnits)
      .where(inArray(settlementUnits.id, [input.unitId, ...input.picked]));
    const self = units.find((u) => u.id === input.unitId);
    if (!self || self.voidedAt !== null || self.side !== input.side) throw notFound();
    if (self.version !== input.version) throw conflict();
    if (self.side === "payable" && (await hasUnconfirmedLine(tx, self.id)))
      throw new BusinessError("rule_violation", payableWeightBlocked("相殺").fact);
    const picked = input.picked.map((id) => units.find((u) => u.id === id));
    for (const u of picked) {
      if (!u || u.partnerId !== self.partnerId || u.side === self.side) throw notFound();
      if (u.voidedAt !== null || (u.side === "payable" && (await hasUnconfirmedLine(tx, u.id)))) throw conflict();
    }

    // 見ていない相殺を黙って取り消さない（減っただけは通す）
    const own = await readLiveOffsets(tx, [self.id]);
    if (own.some((o) => !input.seenOffsetIds.includes(o.offsetId))) throw conflict();

    // 自分の余地 = 相殺上限（自分の相殺は全部自分に触れる）、相手の余地 = 相手の上限 − 自分以外との相殺。どちらも実行のときの値（仮決定 25）
    // units は自分と picked だけ（自分を選ぶと side が同じなので上で止まる）
    const capacity = await offsetCapacities(tx, units, await readLiveCarryovers(tx, [self.id, ...input.picked]));
    const theirs = input.picked.length === 0 ? [] : await readLiveOffsets(tx, input.picked);
    const plan = planOffsetSelection({
      ownRoom: capacity.get(self.id)!,
      picked: input.picked.map((id) => ({
        unitId: id,
        room: offsetRoom({
          capacity: capacity.get(id)!,
          offsets: theirs
            .filter((o) => o.receivableUnitId === id || o.payableUnitId === id)
            .map((o) => ({ counterpartId: counterpartOf(o, id), amount: o.amount })),
          excludeCounterpartId: self.id,
        }),
      })),
    });
    const existing = new Map(own.map((o) => [counterpartOf(o, self.id), o]));
    const added = plan.filter((p) => !existing.has(p.unitId) && p.amount > 0);
    // 既に結んでいる相手は 0 でも残す（仮決定 23）。止めるのは新しい相手だけで全部 0 のとき（何も書かない。仮決定 9）
    if (plan.length > 0 && added.length === 0 && plan.every((p) => !existing.has(p.unitId)))
      throw new BusinessError("rule_violation", OFFSET_COPY.zeroMessage);

    const cancelIds = own.filter((o) => !input.picked.includes(counterpartOf(o, self.id))).map((o) => o.offsetId);
    if (cancelIds.length > 0)
      await tx
        .update(offsets)
        .set(CANCEL_MARK)
        .where(and(inArray(offsets.id, cancelIds), eq(offsets.cancelled, false)));

    // 日付は既存の最初の相殺（日付 → id の先頭。仮決定 6）、無ければ今日
    const offsetDate = own[0]?.offsetDate ?? today;
    const memo = input.memo;
    const kept = plan.flatMap((p) => {
      const o = existing.get(p.unitId);
      return o && (o.amount !== p.amount || o.offsetDate !== offsetDate || o.memo !== memo)
        ? [{ offsetId: o.offsetId, generation: o.generation + 1, amount: p.amount, offsetDate, memo }]
        : [];
    });
    if (kept.length > 0) await tx.insert(offsetGenerations).values(kept);
    for (const p of added) {
      const [row] = await tx
        .insert(offsets)
        .values({
          partnerId: self.partnerId,
          receivableUnitId: self.side === "receivable" ? self.id : p.unitId,
          payableUnitId: self.side === "payable" ? self.id : p.unitId,
          offsetDate,
        })
        .returning({ id: offsets.id });
      await tx
        .insert(offsetGenerations)
        .values({ offsetId: row.id, generation: 1, amount: p.amount, offsetDate, memo });
    }

    // 相手を足した・取り消した組は、額が同じでも両側を締め直す（日付・メモだけの世代は入れない。仮決定 24）
    const cancelledCounterparts = own
      .filter((o) => cancelIds.includes(o.offsetId))
      .map((o) => counterpartOf(o, self.id));
    const pairs = [...cancelledCounterparts, ...added.map((p) => p.unitId)];
    const { version } = await rebalanceAndWrite(tx, scope, {
      operatedUnitId: self.id,
      offsetsChangedOf: pairs.length === 0 ? [] : [self.id, ...pairs],
    });
    return { version: version! };
  });
}
