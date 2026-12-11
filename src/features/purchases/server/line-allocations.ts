// 責務: 仕入の明細に紐づいた販売（取り消していないもの）の読み出しと、紐づけのある明細を直させない守り。設計 2026-12-10-sales-entry-allocation §5.7
// ロックの順（設計 2026-12-11 §4.6）: 仕入側は販売の伝票をロックせず、仕入の明細を ID の昇順で for update してから紐づけを読む
// sales の機能は import せず、表を直接読む（循環を作らない）
import "server-only";

import { and, asc, eq, inArray, isNull, type SQL } from "drizzle-orm";

import type { Db } from "@/platform/db/client";
import { partners, purchaseLines, salesDocuments, salesLineAllocations, salesLines } from "@/platform/db/schema";
import { BusinessError } from "@/platform/errors";
import { foreignKeyViolationConstraint } from "@/platform/tx/pg-errors";

import { Decimal } from "@/core/decimal";
import { allocatedLineMessage } from "../rules/purchase-input";

export type LinkedSale = {
  /** 紐づけ（sales_line_allocations）の id。振り分けで新しい明細へ移すときに選ぶ */
  allocationId: string;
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
      allocationId: salesLineAllocations.id,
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

/** 伝票の明細を ID の昇順で行ロックして読む（取消・確定の前。販売の保存が同じ明細を for share で待つ） */
export const lockDocumentLines = (tx: Db, documentId: string) =>
  tx
    .select({ id: purchaseLines.id, lineNo: purchaseLines.lineNo, fixedAt: purchaseLines.fixedAt })
    .from(purchaseLines)
    .where(eq(purchaseLines.documentId, documentId))
    .orderBy(asc(purchaseLines.id))
    .for("update");

/** 仕入の取消を拒む（紐づけを先に外してもらう）。lineIds は lockDocumentLines でロックした明細 */
export async function guardAllocatedDocument(tx: Db, lineIds: readonly string[]) {
  const numbers = numbersOf(await readLinkedSales(tx, lineIds), lineIds);
  if (numbers.length > 0)
    throw new BusinessError("rule_violation", allocatedLineMessage("仕入を削除できません", numbers));
}

/** 明細を消す。紐づけが（ロックの外から）入っていて外部キーで落ちたら、紐づけの文言で拒む（F-038） */
export async function deleteLinesGuarded(tx: Db, where: SQL | undefined) {
  try {
    // 落ちてもトランザクションを続けて紐づけを読めるよう、セーブポイントの中で消す
    await tx.transaction((sp) => sp.delete(purchaseLines).where(where));
  } catch (e) {
    if (foreignKeyViolationConstraint(e) !== "sales_line_allocations_purchase_line_id_fkey") throw e;
    const ids = (await tx.select({ id: purchaseLines.id }).from(purchaseLines).where(where)).map((l) => l.id);
    throw new BusinessError(
      "rule_violation",
      allocatedLineMessage("消せません", numbersOf(await readLinkedSales(tx, ids), ids)),
    );
  }
}
