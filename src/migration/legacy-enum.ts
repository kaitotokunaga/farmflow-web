// 責務: 移行 SQL の共通部品。旧の smallint／文字の enum を新の値にする CASE（設計 §6.2）。範囲外は例外で移行を止める
import { sql } from "drizzle-orm";

import type { Db } from "@/platform/db/client";

/** 旧の値 → 新の値（設計 §6.2） */
export const LEGACY_ENUMS = {
  purchaseKind: { 0: "purchase", 1: "harvest" },
  roundingTarget: { 0: "payable", 1: "receivable" },
  roundingMethod: { 0: "floor", 1: "ceiling", 2: "round_half_up" },
  pricingMode: { 0: "standard", 1: "weight_settlement" },
  unitPriceTaxMode: { 0: "exclusive", 1: "inclusive" },
  shippingStatus: { 0: "pending", 1: "shipped" },
  settlementSide: { 0: "receivable", 1: "payable" },
  deliveryStatus: { 0: "undelivered", 1: "delivered", 2: "needs_redelivery" },
  cashProgress: { 0: "unpaid", 1: "partial", 2: "paid" },
  needsSettlement: { 0: "false", 1: "true" },
  sealChoice: { 0: "round", 1: "square", 2: "none" },
  adjustmentSign: { 0: "add", 1: "subtract" },
  adjustmentReason: { 0: "stocktake", 1: "discard", 2: "weight_change", 3: "other" },
  backupStatus: { 0: "succeeded", 1: "failed" },
  numberScope: { P: "purchase", H: "harvest", S: "sales", INV: "invoice", PAY: "payment" },
} as const satisfies Record<string, Record<string | number, string>>;

/** 範囲外の値で例外を投げる関数。pg_temp に作るので、接続が閉じれば消える（移行の中で作って消す） */
export async function ensureEnumError(tx: Db): Promise<void> {
  await tx.execute(
    sql.raw(`CREATE OR REPLACE FUNCTION pg_temp.legacy_enum_error(what text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '旧の enum が範囲外: %', what;
END
$$`),
  );
}

/** expr を新の enum（type）に変える SQL。label は例外の文言に出す「表.列」 */
export function enumCase(expr: string, map: Record<string | number, string>, type: string, label: string): string {
  const whens = Object.entries(map)
    .map(([from, to]) => `WHEN ${typeof from === "string" && isNaN(Number(from)) ? `'${from}'` : from} THEN '${to}'`)
    .join(" ");
  return `(CASE ${expr} ${whens} ELSE pg_temp.legacy_enum_error('${label}=' || coalesce(${expr}::text, 'NULL')) END)::${type}`;
}

/** 文を順に流す */
export async function runAll(tx: Db, statements: string[]): Promise<void> {
  for (const s of statements) await tx.execute(sql.raw(s));
}
