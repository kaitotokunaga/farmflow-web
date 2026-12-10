// 責務: 仕入の明細に紐づいた販売（取り消していないもの）の読み出しと、紐づけのある明細を直させない守り。設計 2026-12-10-sales-entry-allocation §5.7
// sales の機能は import せず、表を直接読む（循環を作らない）
import "server-only";

import { and, asc, eq, inArray, isNull } from "drizzle-orm";

import type { Db } from "@/platform/db/client";
import { partners, purchaseLines, salesDocuments, salesLineAllocations, salesLines } from "@/platform/db/schema";
import { BusinessError } from "@/platform/errors";

import { Decimal } from "@/core/decimal";
import { allocatedLineMessage } from "../rules/purchase-input";

export type LinkedSale = {
  salesDocumentId: string;
  salesLineId: string;
  documentNumber: string;
  customerName: string;
  /** 紐づけた kg（十進数の文字列。末尾の 0 は落とす） */
  quantity: string;
};

/** 仕入の明細 id ごとの、紐づいた販売（販売日・番号・明細の並び）。取り消した販売は含めない */
export async function readLinkedSales(db: Db, purchaseLineIds: readonly string[]): Promise<Map<string, LinkedSale[]>> {
  const result = new Map<string, LinkedSale[]>();
  if (purchaseLineIds.length === 0) return result;
  const rows = await db
    .select({
      purchaseLineId: salesLineAllocations.purchaseLineId,
      salesDocumentId: salesDocuments.id,
      salesLineId: salesLines.id,
      documentNumber: salesDocuments.documentNumber,
      customerName: partners.name,
      quantity: salesLineAllocations.quantity,
    })
    .from(salesLineAllocations)
    .innerJoin(salesLines, eq(salesLines.id, salesLineAllocations.salesLineId))
    .innerJoin(salesDocuments, eq(salesDocuments.id, salesLines.documentId))
    .innerJoin(partners, eq(partners.id, salesDocuments.customerId))
    .where(and(inArray(salesLineAllocations.purchaseLineId, [...purchaseLineIds]), isNull(salesDocuments.voidedAt)))
    .orderBy(asc(salesDocuments.salesDate), asc(salesDocuments.documentNumber), asc(salesLines.lineNo));
  for (const { purchaseLineId, quantity, ...r } of rows) {
    const list = result.get(purchaseLineId) ?? [];
    list.push({ ...r, quantity: Decimal.parse(quantity).toKey() });
    result.set(purchaseLineId, list);
  }
  return result;
}

const numbersOf = (linked: Map<string, LinkedSale[]>, ids: readonly string[]) => [
  ...new Set(ids.flatMap((id) => (linked.get(id) ?? []).map((s) => s.documentNumber))),
];

/**
 * 紐づけのある明細を消す・規格を変える保存を拒む。取り消した販売の紐づけは意味が無いので、消す明細からは外す
 * （外さないと外部キーで落ちる）
 */
export async function guardAllocatedLines(
  tx: Db,
  oldLines: readonly { id: string; specId: string }[],
  inputLines: readonly { id: string | null; specId: string }[],
) {
  const kept = new Set(inputLines.flatMap((l) => (l.id === null ? [] : [l.id])));
  const removedIds = oldLines.filter((l) => !kept.has(l.id)).map((l) => l.id);
  const oldSpec = new Map(oldLines.map((l) => [l.id, l.specId]));
  const respecIds = inputLines.flatMap((l) => (l.id !== null && oldSpec.get(l.id) !== l.specId ? [l.id] : []));
  const linked = await readLinkedSales(tx, [...removedIds, ...respecIds]);
  const removed = numbersOf(linked, removedIds);
  if (removed.length > 0) throw new BusinessError("rule_violation", allocatedLineMessage("消せません", removed));
  const respec = numbersOf(linked, respecIds);
  if (respec.length > 0)
    throw new BusinessError("rule_violation", allocatedLineMessage("規格を変えられません", respec));
  if (removedIds.length > 0) {
    // 取り消した販売の紐づけだけが残っている
    await tx.delete(salesLineAllocations).where(inArray(salesLineAllocations.purchaseLineId, removedIds));
  }
}

/** 仕入の取消を拒む（紐づけを先に外してもらう） */
export async function guardAllocatedDocument(tx: Db, documentId: string) {
  const ids = (
    await tx.select({ id: purchaseLines.id }).from(purchaseLines).where(eq(purchaseLines.documentId, documentId))
  ).map((l) => l.id);
  const numbers = numbersOf(await readLinkedSales(tx, ids), ids);
  if (numbers.length > 0)
    throw new BusinessError("rule_violation", allocatedLineMessage("仕入を削除できません", numbers));
}
