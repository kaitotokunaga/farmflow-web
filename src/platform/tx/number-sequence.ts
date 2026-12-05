// 責務: 採番。1 文で次の番号を取る（読んで足す方式だと並行する保存で衝突するため）。採番するのは Web だけ
import "server-only";

import { sql } from "drizzle-orm";

import type { Db } from "@/platform/db/client";
import type { numberScope } from "@/platform/db/schema";

export type NumberScope = (typeof numberScope.enumValues)[number];

/** 同じトランザクションの中で 1 文で次の番号を取る（初回は 1）。period は YYYYMM */
export async function allocateSequence(tx: Db, scope: NumberScope, period: string): Promise<number> {
  const rows = await tx.execute<{ last_value: number }>(sql`
    INSERT INTO number_sequences (scope, period, last_value)
    VALUES (${scope}, ${period}, 1)
    ON CONFLICT (scope, period) DO UPDATE SET last_value = number_sequences.last_value + 1
    RETURNING last_value`);
  return rows[0].last_value;
}
