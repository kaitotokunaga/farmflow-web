// 責務: 最小の販売一覧（販売日で 1 か月分・新しい順・取り消しを除く）。合計は SQL の集計。設計 §5.1
import "server-only";

import { and, desc, eq, gte, isNull, lt, sql } from "drizzle-orm";

import { totalLines } from "@/core/document-amounts";
import { addMonths } from "@/core/date-only";
import { getDb, type Db } from "@/platform/db/client";
import { partners, salesDocuments, salesLines } from "@/platform/db/schema";

export const PAGE_SIZE = 50;

export type SalesDocumentRow = {
  id: string;
  documentNumber: string;
  salesDate: string;
  customerName: string;
  /** 合計の表示行（税区分ごと） */
  totalLines: string[];
  shippingStatus: "pending" | "shipped";
  /** 請求に入っている（算入済み） */
  invoiced: boolean;
};

const amountSums = {
  taxExcluded: sql<string>`coalesce(sum(${salesLines.lineAmount}) filter (where ${salesLines.unitPriceTaxMode} = 'exclusive'), 0)`,
  taxIncluded: sql<string>`coalesce(sum(${salesLines.lineAmount}) filter (where ${salesLines.unitPriceTaxMode} = 'inclusive'), 0)`,
};

/** month は YYYY-MM。page は 1 から */
export async function listSalesDocuments(
  { month, page }: { month: string; page: number },
  db: Db = getDb(),
): Promise<{ rows: SalesDocumentRow[]; hasNext: boolean }> {
  const from = `${month}-01`;
  const docs = await db
    .select({
      id: salesDocuments.id,
      documentNumber: salesDocuments.documentNumber,
      salesDate: salesDocuments.salesDate,
      customerName: partners.name,
      shippingStatus: salesDocuments.shippingStatus,
      settlementUnitId: salesDocuments.settlementUnitId,
      ...amountSums,
    })
    .from(salesDocuments)
    .innerJoin(partners, eq(partners.id, salesDocuments.customerId))
    .leftJoin(salesLines, eq(salesLines.documentId, salesDocuments.id))
    .where(
      and(
        isNull(salesDocuments.voidedAt),
        gte(salesDocuments.salesDate, from),
        lt(salesDocuments.salesDate, addMonths(from, 1)),
      ),
    )
    .groupBy(salesDocuments.id, partners.name)
    .orderBy(desc(salesDocuments.salesDate), desc(salesDocuments.documentNumber))
    .limit(PAGE_SIZE + 1)
    .offset((page - 1) * PAGE_SIZE);
  return {
    rows: docs.slice(0, PAGE_SIZE).map((d) => ({
      id: d.id,
      documentNumber: d.documentNumber,
      salesDate: d.salesDate,
      customerName: d.customerName,
      totalLines: totalLines({
        taxExcluded: Number(d.taxExcluded),
        taxIncluded: Number(d.taxIncluded),
        unconfirmed: false,
      }),
      shippingStatus: d.shippingStatus,
      invoiced: d.settlementUnitId !== null,
    })),
    hasNext: docs.length > PAGE_SIZE,
  };
}
