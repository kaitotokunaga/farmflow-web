// 責務: 切替の移行を 1 トランザクションで流す（設計 §7）。呼び出し側のトランザクションの中で使い、失敗したら投げて全体を戻す
import { sql } from "drizzle-orm";

import type { DateOnly } from "@/core/primitives";
import type { Db } from "@/platform/db/client";
import { seed } from "@/platform/db/seed";

import { copyDocuments } from "./copy-documents";
import { copyMasters } from "./copy-masters";
import { copyNumbering } from "./copy-numbering";
import { copySettlements } from "./copy-settlements";
import { postcheck, rowCounts, type RowCount } from "./postcheck";
import { precheck, type PrecheckItem } from "./precheck";
import { buildSettlementVersions } from "./snapshots/build-settlement-versions";
import { loadLegacyStore } from "./snapshots/load-legacy-store";

export type CutoverReport = { info: PrecheckItem[]; counts: RowCount[]; inventoryDiffs: Record<string, unknown>[] };

/** public の表で 1 行でもあるものの名前 */
async function nonEmptyPublicTables(tx: Db): Promise<string[]> {
  const tables = await tx.execute<{ name: string }>(
    sql`SELECT c.relname AS name FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p')
        ORDER BY 1`,
  );
  const out: string[] = [];
  for (const { name } of tables) {
    const [r] = await tx.execute<{ has: boolean }>(
      sql`SELECT EXISTS (SELECT 1 FROM ${sql.identifier("public")}.${sql.identifier(name)}) AS has`,
    );
    if (r.has) out.push(name);
  }
  return out;
}

export async function runCutover(tx: Db, today: DateOnly): Promise<CutoverReport> {
  const filled = await nonEmptyPublicTables(tx);
  if (filled.length > 0) throw new Error(`public が空でない: ${filled.join(", ")}`);
  await tx.execute(sql.raw(`SET LOCAL statement_timeout = 0`));

  const pre = await precheck(tx);
  const blocking = pre.blocking.filter((b) => b.count > 0);
  if (blocking.length > 0) {
    throw new Error(`移行の前の確認で止めた: ${blocking.map((b) => `${b.name}=${b.count}`).join(", ")}`);
  }

  // 伝票が請求／支払を指すので、請求／支払を先に移す
  await copyMasters(tx);
  await copySettlements(tx);
  await copyDocuments(tx);
  const store = await loadLegacyStore(tx, today);
  await buildSettlementVersions(tx, store);
  await seed(tx);
  await copyNumbering(tx);
  const inventoryDiffs = await postcheck(tx, store);

  return { info: pre.info, counts: await rowCounts(tx), inventoryDiffs };
}
