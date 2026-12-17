// 責務: 精算（設計 §5.9。仮決定 43〜53）。1 つの取引先のチェックした請求／支払を、1 トランザクションで
//       相殺（古い順 × 古い順・余地の min）→ 入金／出金（残額のある最も古い 1 件へ）→ 前からの未充当の充当（入金日以前・FIFO）まで片付ける。
//       額はどれも実行のときに計算し直す（列と画面の見込みを信じない）。既にある相殺は切り直さない。側は入力の cashSide のまま決め直さない
import "server-only";

import { and, eq, inArray } from "drizzle-orm";

import { getDb, type Db } from "@/platform/db/client";
import { offsetGenerations, offsets, settlementUnits } from "@/platform/db/schema";
import { BusinessError, conflict, notFound } from "@/platform/errors";
import { runInTransaction } from "@/platform/tx/run-in-transaction";

import { offsetRoom } from "../rules/offsets";
import {
  NEW_CASH_ENTRY,
  noRemainingMessage,
  planSettlementCash,
  planSettlementOffsets,
  SETTLE_COPY,
  type SettlePartnerInput,
  type SettleResult,
} from "../rules/settle-partner";
import { payableWeightBlocked } from "../rules/settlement-input";

import { insertBalanceAllocations, insertPostedCash } from "./cash-posting";
import {
  lockPartnerEntries,
  overpayOf,
  readLockedSources,
  unconfirmedUnitIds,
  writeSettlementState,
} from "./cash-state";
import { offsetCapacities, readLiveCarryovers, readLiveOffsets, rebalanceAndWrite, rebalanceScope } from "./rebalance";
import { lockSettlementScope } from "./settlement-scope";

export async function settlePartner(
  userId: string,
  input: SettlePartnerInput,
  db: Db = getDb(),
): Promise<SettleResult> {
  return runInTransaction(db, userId, async (tx) => {
    const picked = [
      ...input.receivables.map((u) => ({ ...u, side: "receivable" as const })),
      ...input.payables.map((u) => ({ ...u, side: "payable" as const })),
    ];
    const ids = picked.map((u) => u.id);
    // 1. 請求／支払の段（成分ごと。1 トランザクション 1 回）
    const scope = await lockSettlementScope(tx, ids);

    // 2. 検証: not_found → version → 清算重量未確定（仮決定 46）
    const rows = await tx
      .select({
        id: settlementUnits.id,
        side: settlementUnits.side,
        partnerId: settlementUnits.partnerId,
        voidedAt: settlementUnits.voidedAt,
        version: settlementUnits.version,
      })
      .from(settlementUnits)
      .where(inArray(settlementUnits.id, ids));
    const rowOf = (id: string) => rows.find((r) => r.id === id);
    for (const p of picked) {
      const r = rowOf(p.id);
      if (!r || r.voidedAt !== null || r.side !== p.side || r.partnerId !== input.partnerId) throw notFound();
    }
    if (picked.some((p) => rowOf(p.id)!.version !== p.version)) throw conflict();
    if (
      (
        await unconfirmedUnitIds(
          tx,
          input.payables.map((u) => u.id),
        )
      ).size > 0
    )
      throw new BusinessError("rule_violation", payableWeightBlocked("精算").fact);

    // 3. 入金／出金の段（額 > 0 のときだけ）: 原資と成分に充当を持つ入金を 1 つの文で ID 昇順に。書き戻し（6）の前に取る（§5.9・§8）
    const cashSide = input.amount > 0 ? input.cashSide : null;
    const lockedEntryIds = cashSide ? await lockPartnerEntries(tx, input.partnerId, cashSide, scope) : [];

    // 4. 成分を再充当してから、チェックした行の余地で新しい相殺の組を決める（既にある組は足さない。仮決定 45・50）
    await rebalanceScope(tx, scope);
    const units = await tx
      .select({
        id: settlementUnits.id,
        side: settlementUnits.side,
        issueDate: settlementUnits.issueDate,
        unitNumber: settlementUnits.unitNumber,
        clearingAmount: settlementUnits.clearingAmount,
      })
      .from(settlementUnits)
      .where(inArray(settlementUnits.id, ids));
    const live = await readLiveOffsets(tx, ids);
    const capacity = await offsetCapacities(tx, units, await readLiveCarryovers(tx, ids));
    const settleUnits = (side: "receivable" | "payable") =>
      units
        .filter((u) => u.side === side)
        .map((u) => ({
          id: u.id,
          issueDate: u.issueDate,
          unitNumber: u.unitNumber,
          room: offsetRoom({
            capacity: capacity.get(u.id)!,
            offsets: live
              .filter((o) => o.receivableUnitId === u.id || o.payableUnitId === u.id)
              .map((o) => ({
                counterpartId: o.receivableUnitId === u.id ? o.payableUnitId : o.receivableUnitId,
                amount: o.amount,
              })),
          }),
        }));
    const plan = planSettlementOffsets({
      receivables: settleUnits("receivable"),
      payables: settleUnits("payable"),
      linked: live.map((o) => ({ receivableId: o.receivableUnitId, payableId: o.payableUnitId })),
    });
    for (const p of plan) {
      const [row] = await tx
        .insert(offsets)
        .values({
          partnerId: input.partnerId,
          receivableUnitId: p.receivableId,
          payableUnitId: p.payableId,
          offsetDate: input.entryDate,
        })
        .returning({ id: offsets.id });
      await tx
        .insert(offsetGenerations)
        .values({ offsetId: row.id, generation: 1, amount: p.amount, offsetDate: input.entryDate, memo: input.memo });
    }

    // 5. 何もしない入力（仮決定 49）
    if (!cashSide && plan.length === 0) throw new BusinessError("rule_violation", SETTLE_COPY.nothing);

    // 6. 書き戻し（新しい組の両側は額が同じでも締め直す。仮決定 51）
    await rebalanceAndWrite(tx, scope, {
      operatedUnitId: null,
      offsetsChangedOf: plan.flatMap((p) => [p.receivableId, p.payableId]),
    });

    const offsetTotal = plan.reduce((sum, p) => sum + p.amount, 0);
    if (!cashSide) return { offsetCount: plan.length, offsetTotal, cash: null, overpay: null };

    // 7. 現金: 残額は 6 が書いた列、原資は 6 の後に読む（超過外しで増えていることがある）
    const cashUnits = await tx
      .select({
        id: settlementUnits.id,
        issueDate: settlementUnits.issueDate,
        unitNumber: settlementUnits.unitNumber,
        difference: settlementUnits.difference,
      })
      .from(settlementUnits)
      .where(and(inArray(settlementUnits.id, ids), eq(settlementUnits.side, cashSide)));
    const { sources, balance } = await readLockedSources(tx, input.partnerId, cashSide, lockedEntryIds);
    const cash = planSettlementCash({
      units: cashUnits,
      amount: input.amount,
      entryDate: input.entryDate,
      sources,
      balance,
    });
    if (!cash.direct) throw new BusinessError("rule_violation", noRemainingMessage(cashSide));

    const entryId = await insertPostedCash(
      tx,
      { id: cash.direct.unitId, side: cashSide, partnerId: input.partnerId },
      { amount: input.amount, allocated: cash.direct.amount, entryDate: input.entryDate, memo: input.memo },
    );
    for (const a of cash.applied) {
      await insertBalanceAllocations(
        tx,
        { id: a.unitId, side: cashSide },
        a.allocations.map((x) => ({ ...x, cashEntryId: x.cashEntryId === NEW_CASH_ENTRY ? entryId : x.cashEntryId })),
        input.entryDate,
      );
    }
    for (const unitId of [cash.direct.unitId, ...cash.applied.map((a) => a.unitId)])
      await writeSettlementState(tx, scope, unitId);

    // 8. 結果（実際の額。仮決定 52）
    const appliedTotal =
      cash.direct.amount + cash.applied.flatMap((a) => a.allocations).reduce((sum, x) => sum + x.amount, 0);
    return {
      offsetCount: plan.length,
      offsetTotal,
      cash: { side: cashSide, amount: input.amount, appliedTotal },
      overpay: cash.rest > 0 ? await overpayOf(tx, input.partnerId, cashSide, cash.rest) : null,
    };
  });
}
