// 責務: 取引先の集計の読み取り（一覧・全体のカード・取引先 1 件・絞り込みの候補）。設計 §4.6・§6.4・§6.5。
//       一覧と全体はビュー partner_activity_summaries、1 件はビューと同じ式を取引先 1 件に絞った SQL（停止中も出す。自社は出さない）
import "server-only";

import { and, asc, desc, eq, gt, ilike, or, sql, type SQL } from "drizzle-orm";

import type { AnyPgColumn } from "drizzle-orm/pg-core";

import { escapeLike } from "@/core/list-query";
import { getDb, type Db } from "@/platform/db/client";
import { partnerActivitySummaries, partners } from "@/platform/db/schema";

import type { PartnerListFilter } from "../rules/partner-activity";

export type PartnerSummary = typeof partnerActivitySummaries.$inferSelect;
export type PartnerTotals = Omit<PartnerSummary, "partnerId" | "partnerName" | "isSupplier" | "isCustomer">;

const v = partnerActivitySummaries;
const AMOUNT_KEYS = [
  "receivableOpen",
  "payableOpen",
  "unassignedReceivableTaxExcluded",
  "unassignedReceivableTaxIncluded",
  "unassignedPayableTaxExcluded",
  "unassignedPayableTaxIncluded",
  "depositBalance",
  "prepaidBalance",
  "purchaseCount",
  "payableTargetTotal",
  "salesCount",
  "receivableTargetTotal",
] as const satisfies readonly (keyof PartnerTotals)[];

const anyPositive = (...cols: AnyPgColumn[]) => or(...cols.map((c) => gt(c, 0)))!;

/** 一覧の行（利用中の取引先。WinUI ListOrder.Partners: 作成時刻の降順 → 名前）。要対応 = その系統の未算入・未出金／未入金・未充当のどれかが正 */
export async function listPartnerSummaries(filter: PartnerListFilter, db: Db = getDb()): Promise<PartnerSummary[]> {
  const conds: SQL[] = [];
  if (filter.partnerId) conds.push(eq(v.partnerId, filter.partnerId));
  if (filter.purchase === "needs")
    conds.push(
      anyPositive(v.unassignedPayableTaxExcluded, v.unassignedPayableTaxIncluded, v.payableOpen, v.prepaidBalance),
    );
  if (filter.sales === "needs")
    conds.push(
      anyPositive(
        v.unassignedReceivableTaxExcluded,
        v.unassignedReceivableTaxIncluded,
        v.receivableOpen,
        v.depositBalance,
      ),
    );
  if (filter.q) conds.push(ilike(v.partnerName, `%${escapeLike(filter.q)}%`));
  const rows = await db
    .select()
    .from(v)
    .innerJoin(partners, eq(partners.id, v.partnerId))
    .where(and(...conds))
    .orderBy(desc(partners.createdAt), asc(partners.name));
  return rows.map((r) => r.partner_activity_summaries);
}

/** 絞り込みの取引先の候補（利用中・自社を除く。一覧と同じ並び） */
export function listPartnerOptions(db: Db = getDb()): Promise<{ id: string; name: string }[]> {
  return db
    .select({ id: partners.id, name: partners.name })
    .from(partners)
    .where(and(eq(partners.isSystemCompany, false), eq(partners.isSuspended, false)))
    .orderBy(desc(partners.createdAt), asc(partners.name));
}

/** 全体のカード（ビュー全体の和。絞り込みに関係なく） */
export async function sumPartnerSummaries(db: Db = getDb()): Promise<PartnerTotals> {
  const [row] = await db
    .select(
      Object.fromEntries(
        AMOUNT_KEYS.map((k) => [k, sql<number>`COALESCE(sum(${v[k]}), 0)::integer`.mapWith(Number)]),
      ) as Record<(typeof AMOUNT_KEYS)[number], SQL.Aliased<number> | SQL<number>>,
    )
    .from(v);
  return row as PartnerTotals;
}

/** 取引先 1 件（ビュー views.ts の partner_activity_summaries と同じ式。最後の条件だけ違い、停止中も出す）。無い・自社は null */
export async function getPartnerSummary(partnerId: string, db: Db = getDb()): Promise<PartnerSummary | null> {
  const rows = await db.execute<PartnerSummary>(sql`
WITH units AS (
  SELECT u.partner_id, u.side,
    sum(GREATEST(0, u.target_amount - u.allocated_total))::integer AS open_amt,
    sum(CASE
      WHEN u.side = 'payable' AND EXISTS (
        SELECT 1 FROM purchase_documents pd JOIN purchase_lines pl ON pl.document_id = pd.id
        WHERE pd.settlement_unit_id = u.id AND pd.voided_at IS NULL AND pd.kind = 'purchase' AND pl.quantity IS NULL
      ) THEN 0
      ELSE u.target_amount
    END)::integer AS target_amt
  FROM settlement_units u
  WHERE u.voided_at IS NULL AND u.partner_id = ${partnerId}
  GROUP BY u.partner_id, u.side
), purchases AS (
  SELECT d.partner_id,
    count(DISTINCT d.id)::integer AS purchase_count,
    COALESCE(sum(pl.line_amount) FILTER (WHERE d.settlement_unit_id IS NULL AND pl.unit_price_tax_mode = 'exclusive'), 0)::integer AS ex,
    COALESCE(sum(pl.line_amount) FILTER (WHERE d.settlement_unit_id IS NULL AND pl.unit_price_tax_mode = 'inclusive'), 0)::integer AS inc
  FROM purchase_documents d
  LEFT JOIN purchase_lines pl ON pl.document_id = d.id
  WHERE d.voided_at IS NULL AND d.kind = 'purchase' AND d.partner_id = ${partnerId}
  GROUP BY d.partner_id
), sales AS (
  SELECT d.customer_id AS partner_id,
    count(DISTINCT d.id)::integer AS sales_count,
    COALESCE(sum(sl.line_amount) FILTER (WHERE d.settlement_unit_id IS NULL AND sl.unit_price_tax_mode = 'exclusive'), 0)::integer AS ex,
    COALESCE(sum(sl.line_amount) FILTER (WHERE d.settlement_unit_id IS NULL AND sl.unit_price_tax_mode = 'inclusive'), 0)::integer AS inc
  FROM sales_documents d
  LEFT JOIN sales_lines sl ON sl.document_id = d.id
  WHERE d.voided_at IS NULL AND d.customer_id = ${partnerId}
  GROUP BY d.customer_id
), cash_kind AS (
  SELECT partner_id, side,
    sum(amount)::integer AS tx_total,
    sum(allocated_amount)::integer AS claim_total,
    sum(unallocated_amount)::integer AS from_entries,
    sum(unlinked_refund_amount)::integer AS unlinked
  FROM cash_entry_balances
  WHERE partner_id = ${partnerId}
  GROUP BY partner_id, side
), balances AS (
  -- 未リンクの返金があれば「符号付き合計 − 請求充当」（Q-068）
  SELECT partner_id, side, CASE WHEN unlinked > 0 THEN tx_total - claim_total ELSE from_entries END AS balance
  FROM cash_kind
)
SELECT p.id AS "partnerId", p.name AS "partnerName", p.is_supplier AS "isSupplier", p.is_customer AS "isCustomer",
  COALESCE(ur.open_amt, 0) AS "receivableOpen",
  COALESCE(up.open_amt, 0) AS "payableOpen",
  COALESCE(s.ex, 0) AS "unassignedReceivableTaxExcluded",
  COALESCE(s.inc, 0) AS "unassignedReceivableTaxIncluded",
  COALESCE(pr.ex, 0) AS "unassignedPayableTaxExcluded",
  COALESCE(pr.inc, 0) AS "unassignedPayableTaxIncluded",
  COALESCE(br.balance, 0) AS "depositBalance",
  COALESCE(bd.balance, 0) AS "prepaidBalance",
  COALESCE(pr.purchase_count, 0) AS "purchaseCount",
  COALESCE(up.target_amt, 0) AS "payableTargetTotal",
  COALESCE(s.sales_count, 0) AS "salesCount",
  COALESCE(ur.target_amt, 0) AS "receivableTargetTotal"
FROM partners p
LEFT JOIN units ur ON ur.partner_id = p.id AND ur.side = 'receivable'
LEFT JOIN units up ON up.partner_id = p.id AND up.side = 'payable'
LEFT JOIN purchases pr ON pr.partner_id = p.id
LEFT JOIN sales s ON s.partner_id = p.id
LEFT JOIN balances br ON br.partner_id = p.id AND br.side = 'receivable'
LEFT JOIN balances bd ON bd.partner_id = p.id AND bd.side = 'payable'
WHERE p.id = ${partnerId} AND NOT p.is_system_company`);
  return rows[0] ?? null;
}
