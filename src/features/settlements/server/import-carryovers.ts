// 責務: 繰越の取込（設計 §4.5・§4.6・§5.4。WinUI SBS CreateCarryover・Detail ImportCarryover_Click）。
//       元を 発行日 → 番号 の順に 1 件ずつ、成分を再充当してから今の差額で候補か確かめ、額 = その差額で繰越を足す（仮決定 41）。
//       1 件でも候補でなければ全部止める（仮決定 8）。最後に 1 回だけ書き戻す（元は交付を据え置き、先は再交付必要）
import "server-only";

import { inArray, sql } from "drizzle-orm";

import type { DateOnly } from "@/core/primitives";
import { getDb, type Db } from "@/platform/db/client";
import { carryovers, settlementUnits } from "@/platform/db/schema";
import { BusinessError, conflict, notFound } from "@/platform/errors";
import { runInTransaction } from "@/platform/tx/run-in-transaction";

import {
  CARRYOVER_COPY,
  compareCarryoverSources,
  isCarryoverCandidate,
  type ImportCarryoversInput,
} from "../rules/carryover";

import { liveDifference, readCarryoverLinks } from "./carryovers";
import { hasUnconfirmedLine } from "./cash-state";
import { rebalanceAndWrite, rebalanceScope } from "./rebalance";
import { lockSettlementScope } from "./settlement-scope";

export async function importCarryovers(
  userId: string,
  input: ImportCarryoversInput,
  today: DateOnly,
  db: Db = getDb(),
): Promise<{ version: number }> {
  return runInTransaction(db, userId, async (tx) => {
    const scope = await lockSettlementScope(tx, [input.unitId, ...input.fromUnitIds]);

    const units = await tx
      .select({
        id: settlementUnits.id,
        side: settlementUnits.side,
        partnerId: settlementUnits.partnerId,
        issueDate: settlementUnits.issueDate,
        unitNumber: settlementUnits.unitNumber,
        voidedAt: settlementUnits.voidedAt,
        version: settlementUnits.version,
      })
      .from(settlementUnits)
      .where(inArray(settlementUnits.id, [input.unitId, ...input.fromUnitIds]));
    const to = units.find((u) => u.id === input.unitId);
    // 先が清算重量未確定の支払でも止めない（仮決定 38）
    if (!to || to.voidedAt !== null || to.side !== input.side) throw notFound();
    if (to.version !== input.version) throw conflict();
    const sources = input.fromUnitIds.map((id) => units.find((u) => u.id === id));
    if (sources.some((u) => u === undefined)) throw notFound();

    for (const from of sources.map((u) => u!).sort(compareCarryoverSources)) {
      // 前の元の繰越で先の相殺上限が上がるので、元ごとに再充当してから差額を読む（WinUI SBS:1022-1023）
      await rebalanceScope(tx, scope);
      const candidate = {
        ...from,
        voided: from.voidedAt !== null,
        amountUnconfirmed: from.side === "payable" && (await hasUnconfirmedLine(tx, from.id)),
        difference: await liveDifference(tx, scope, from.id),
      };
      const links = await readCarryoverLinks(tx, { partnerId: to.partnerId, side: to.side });
      if (!isCarryoverCandidate(to, candidate, links))
        throw new BusinessError("rule_violation", CARRYOVER_COPY.notCandidate);
      await tx.insert(carryovers).values({
        partnerId: to.partnerId,
        side: to.side,
        fromUnitId: from.id,
        toUnitId: to.id,
        amount: candidate.difference,
        carryoverDate: today,
        // 同じトランザクションで足す繰越にも作った順が付くよう、開始時刻でなく今の時刻にする
        createdAt: sql`clock_timestamp()`,
      });
    }

    const { version } = await rebalanceAndWrite(tx, scope, {
      operatedUnitId: to.id,
      keepDeliveryOf: input.fromUnitIds,
    });
    return { version: version! };
  });
}
