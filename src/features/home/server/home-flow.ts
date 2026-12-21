// 責務: ホームの「今月の流れ」の読み取り。先月 1 日〜今日の日ごとの伝票の合計を 1 回読み、buildFlow で線にする
// 「やること」は遷移先と同じ読みを使うが（home-todos.ts）、図の数字（外税と内税の明細金額の和）は遷移先に同じものが無いので、ビューを直接読む
import "server-only";

import { and, gte, lte } from "drizzle-orm";

import { addMonths } from "@/core/date-only";
import type { DateOnly } from "@/core/primitives";
import { getDb, type Db } from "@/platform/db/client";
import { documentDailyTotals } from "@/platform/db/schema";

import { buildFlow, type Flow } from "../rules/flow";

export async function readHomeFlow(today: DateOnly, db: Db = getDb()): Promise<Flow> {
  const from = addMonths(`${today.slice(0, 7)}-01`, -1);
  const rows = await db
    .select({
      bizDate: documentDailyTotals.bizDate,
      stream: documentDailyTotals.stream,
      amountTaxExcluded: documentDailyTotals.amountTaxExcluded,
      amountTaxIncluded: documentDailyTotals.amountTaxIncluded,
    })
    .from(documentDailyTotals)
    .where(and(gte(documentDailyTotals.bizDate, from), lte(documentDailyTotals.bizDate, today)));
  return buildFlow(rows, today);
}
