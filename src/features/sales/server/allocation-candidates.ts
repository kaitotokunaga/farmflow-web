// 責務: 販売の紐づけ先の候補（同じ規格・取り消していない仕入の明細）と、ほかの販売が紐づけた kg の合計。設計 §5.3
import "server-only";

import { and, asc, eq, isNull, sql } from "drizzle-orm";

import { Decimal } from "@/core/decimal";
import { getDb, type Db } from "@/platform/db/client";
import {
  partners,
  purchaseDocuments,
  purchaseLines,
  salesDocuments,
  salesLineAllocations,
  salesLines,
} from "@/platform/db/schema";

export type AllocationCandidate = {
  purchaseLineId: string;
  purchaseDocumentId: string;
  /** 仕入か収穫か（詳細の画面が違う） */
  kind: "purchase" | "harvest";
  documentNumber: string;
  purchaseDate: string;
  partnerId: string;
  partnerName: string;
  /** 十進数の文字列（末尾の 0 は落とす） */
  grossQuantity: string | null;
  inboundQuantity: string;
  allocatedElsewhere: string;
};

/** 外側の purchase_lines の明細に、取り消していない販売（excludeSalesDocumentId の販売を除く）が紐づけた kg の合計 */
export const allocatedElsewhereSql = (excludeSalesDocumentId: string | null) =>
  sql<string>`coalesce((
    SELECT sum(${salesLineAllocations.quantity})
    FROM ${salesLineAllocations}
    JOIN ${salesLines} ON ${salesLines.id} = ${salesLineAllocations.salesLineId}
    JOIN ${salesDocuments} ON ${salesDocuments.id} = ${salesLines.documentId}
    WHERE ${salesLineAllocations.purchaseLineId} = ${purchaseLines.id}
      AND ${salesDocuments.voidedAt} IS NULL
      AND (${excludeSalesDocumentId}::uuid IS NULL OR ${salesDocuments.id} <> ${excludeSalesDocumentId}::uuid)
  ), 0)`;

export const keyOrNull = (s: string | null) => (s === null ? null : Decimal.parse(s).toKey());

/** 古い順（仕入日 → 番号 → 明細の並び）。収穫も含む。確定の除外は販売 3 */
export async function listAllocationCandidates(
  input: { specId: string; excludeSalesDocumentId: string | null },
  db: Db = getDb(),
): Promise<AllocationCandidate[]> {
  const rows = await db
    .select({
      purchaseLineId: purchaseLines.id,
      purchaseDocumentId: purchaseDocuments.id,
      kind: purchaseDocuments.kind,
      documentNumber: purchaseDocuments.documentNumber,
      purchaseDate: purchaseDocuments.purchaseDate,
      partnerId: purchaseLines.partnerId,
      partnerName: partners.name,
      grossQuantity: purchaseLines.grossQuantity,
      inboundQuantity: purchaseLines.inboundQuantity,
      allocatedElsewhere: allocatedElsewhereSql(input.excludeSalesDocumentId),
    })
    .from(purchaseLines)
    .innerJoin(purchaseDocuments, eq(purchaseDocuments.id, purchaseLines.documentId))
    .innerJoin(partners, eq(partners.id, purchaseLines.partnerId))
    .where(and(eq(purchaseLines.specId, input.specId), isNull(purchaseDocuments.voidedAt)))
    .orderBy(asc(purchaseDocuments.purchaseDate), asc(purchaseDocuments.documentNumber), asc(purchaseLines.lineNo));
  return rows.map((r) => ({
    ...r,
    grossQuantity: keyOrNull(r.grossQuantity),
    inboundQuantity: Decimal.parse(r.inboundQuantity).toKey(),
    allocatedElsewhere: Decimal.parse(r.allocatedElsewhere).toKey(),
  }));
}
