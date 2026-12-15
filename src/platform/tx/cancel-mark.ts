// 責務: 追記だけの表（入出金・充当など）の取消マークの列。取消した人は runInTransaction が入れた app.user_id（ADR 010）
import "server-only";

import { sql } from "drizzle-orm";

/** `.set(CANCEL_MARK)` で使う。トリガーは false → true の切り替えだけを通すので、WHERE に `NOT cancelled` を足す */
export const CANCEL_MARK = {
  cancelled: true,
  cancelledAt: sql`now()`,
  cancelledBy: sql`nullif(current_setting('app.user_id', true), '')::uuid`,
};
