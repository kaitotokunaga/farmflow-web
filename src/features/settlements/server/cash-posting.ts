// 責務: 入金／出金の行と充当の INSERT の部品（設計 §4.1・§4.2）。ロック・検証・状態の書き戻しはしない（トランザクションとロックは呼び手が持つ）
import "server-only";

import type { DateOnly } from "@/core/primitives";
import type { Db } from "@/platform/db/client";
import { cashAllocations, cashEntries } from "@/platform/db/schema";

import type { Side } from "../rules/settlement-close";

/** 入金／出金の行と、allocated > 0 なら請求／支払への充当 1 行（充当日 = 入金日）。返すのは入金の id */
export async function insertPostedCash(
  tx: Db,
  unit: { id: string; side: Side; partnerId: string },
  i: { amount: number; allocated: number; entryDate: DateOnly; memo: string | null },
): Promise<string> {
  const [entry] = await tx
    .insert(cashEntries)
    .values({ side: unit.side, partnerId: unit.partnerId, entryDate: i.entryDate, amount: i.amount, memo: i.memo })
    .returning({ id: cashEntries.id });
  if (i.allocated > 0) {
    await tx.insert(cashAllocations).values({
      side: unit.side,
      cashEntryId: entry.id,
      settlementUnitId: unit.id,
      amount: i.allocated,
      allocationDate: i.entryDate,
    });
  }
  return entry.id;
}

/** 未充当の入金から請求／支払への充当（充当日はどれも allocationDate）。空なら何もしない */
export async function insertBalanceAllocations(
  tx: Db,
  unit: { id: string; side: Side },
  allocations: readonly { cashEntryId: string; amount: number }[],
  allocationDate: DateOnly,
): Promise<void> {
  if (allocations.length === 0) return;
  await tx.insert(cashAllocations).values(
    allocations.map((a) => ({
      cashEntryId: a.cashEntryId,
      amount: a.amount,
      side: unit.side,
      settlementUnitId: unit.id,
      allocationDate,
    })),
  );
}
