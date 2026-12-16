// 責務: 相殺 1 本の取消（設計 §4.4・§5.4。WinUI SettlementUnitDetailPage の［取り消す］）。行は消さず取消マークにし、両側の成分を再充当して書き戻す
import "server-only";

import { and, eq } from "drizzle-orm";

import { getDb, type Db } from "@/platform/db/client";
import { offsets, settlementUnits } from "@/platform/db/schema";
import { BusinessError, conflict, notFound } from "@/platform/errors";
import { CANCEL_MARK } from "@/platform/tx/cancel-mark";
import { runInTransaction } from "@/platform/tx/run-in-transaction";

import { CASH_MESSAGES } from "../rules/cash";
import type { CancelOffsetInput } from "../rules/offsets";

import { rebalanceAndWrite } from "./rebalance";
import { lockSettlementScope } from "./settlement-scope";

export async function cancelOffset(
  userId: string,
  input: CancelOffsetInput,
  db: Db = getDb(),
): Promise<{ version: number }> {
  return runInTransaction(db, userId, async (tx) => {
    const readOffset = async () => (await tx.select().from(offsets).where(eq(offsets.id, input.offsetId)))[0];
    const found = await readOffset();
    const ownId = found && (input.side === "receivable" ? found.receivableUnitId : found.payableUnitId);
    if (ownId !== input.unitId) throw notFound();
    const scope = await lockSettlementScope(tx, [found.receivableUnitId, found.payableUnitId]);
    if ((await readOffset()).cancelled) throw new BusinessError("rule_violation", CASH_MESSAGES.alreadyCancelled);
    const [self] = await tx
      .select({ version: settlementUnits.version, voidedAt: settlementUnits.voidedAt })
      .from(settlementUnits)
      .where(eq(settlementUnits.id, input.unitId));
    if (!self || self.voidedAt !== null) throw notFound();
    if (self.version !== input.version) throw conflict();

    await tx
      .update(offsets)
      .set(CANCEL_MARK)
      .where(and(eq(offsets.id, input.offsetId), eq(offsets.cancelled, false)));
    const { version } = await rebalanceAndWrite(tx, scope, {
      operatedUnitId: input.unitId,
      offsetsChangedOf: [found.receivableUnitId, found.payableUnitId],
    });
    return { version: version! };
  });
}
