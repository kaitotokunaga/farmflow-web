// 責務: 仕入明細の振り分け（元の明細から総重量・付帯数量の一部を切り出して後ろに足し、選んだ販売の紐づけを付け替える）を 1 トランザクションで通す。設計 2026-12-10-purchase-line-split §4.3・2026-12-11-purchase-fix-and-inbound-removal §4.5・§4.6
import "server-only";

import { and, asc, eq, inArray, isNull } from "drizzle-orm";

import { readSalesSnapshot } from "@/features/sales";
import { getDb, type Db } from "@/platform/db/client";
import {
  purchaseDocuments,
  purchaseLines,
  salesDocuments,
  salesLineAllocations,
  salesLines,
} from "@/platform/db/schema";
import { BusinessError, conflict, INVALID_INPUT_MESSAGE } from "@/platform/errors";
import { runInTransaction } from "@/platform/tx/run-in-transaction";
import { appendVersion, bumpVersion } from "@/platform/tx/version";

import { fixedLineMessage } from "../rules/line-fix";
import {
  isSplittable,
  SPLIT_PAID_MESSAGE,
  splitAuxiliaries,
  splitLine,
  type SplitLineInput,
} from "../rules/line-split";

import { lockDocumentLines } from "./line-allocations";
import { savePurchase } from "./save-purchase";
import { readLineEditInput } from "./settle-purchase-line";

/** 移す紐づけの販売の伝票（ID の昇順）を行ロックする */
async function lockMovedSales(tx: Db, allocationIds: readonly string[]) {
  if (allocationIds.length === 0) return [];
  const docIds = (
    await tx
      .selectDistinct({ id: salesLines.documentId })
      .from(salesLineAllocations)
      .innerJoin(salesLines, eq(salesLines.id, salesLineAllocations.salesLineId))
      .where(inArray(salesLineAllocations.id, [...allocationIds]))
  ).map((r) => r.id);
  if (docIds.length === 0) return [];
  return await tx
    .select({ id: salesDocuments.id, version: salesDocuments.version })
    .from(salesDocuments)
    .where(inArray(salesDocuments.id, docIds))
    .orderBy(asc(salesDocuments.id))
    .for("update");
}

export async function splitPurchaseLine(
  userId: string,
  input: SplitLineInput,
  db: Db = getDb(),
): Promise<{ id: string; version: number }> {
  const moveIds = [...new Set(input.moveAllocationIds)];
  return runInTransaction(db, userId, async (tx) => {
    // ロックの順は 販売の伝票 → 仕入の伝票 → 仕入の明細（設計 2026-12-11 §4.6。保存・確定と同じ順）
    const lockedSales = await lockMovedSales(tx, moveIds);
    const [doc] = await tx
      .select({ settlementUnitId: purchaseDocuments.settlementUnitId })
      .from(purchaseDocuments)
      .where(eq(purchaseDocuments.id, input.documentId))
      .for("update");
    if (doc?.settlementUnitId) throw new BusinessError("rule_violation", SPLIT_PAID_MESSAGE);
    const locked = await lockDocumentLines(tx, input.documentId);
    const { save, index } = await readLineEditInput(tx, input);
    if (locked.find((l) => l.id === input.lineId)?.fixedAt)
      throw new BusinessError("rule_violation", fixedLineMessage(index + 1, "振り分けられません"));
    const original = save.lines[index];
    // 画面が古いと、清算重量が入った・総重量が正でない明細が来うる
    if (
      !isSplittable({
        weightSettlement: original.pricingMode === "weight_settlement",
        settled: original.quantity !== null,
        grossQuantity: original.grossQuantity,
      })
    )
      throw new BusinessError("invalid_input", INVALID_INPUT_MESSAGE);

    // ロックの後に、移す紐づけがまだこの明細のもので、販売が取り消されていないかを確かめ直す
    if (moveIds.length > 0) {
      const moving = await tx
        .select({ documentId: salesLines.documentId })
        .from(salesLineAllocations)
        .innerJoin(salesLines, eq(salesLines.id, salesLineAllocations.salesLineId))
        .innerJoin(salesDocuments, eq(salesDocuments.id, salesLines.documentId))
        .where(
          and(
            inArray(salesLineAllocations.id, moveIds),
            eq(salesLineAllocations.purchaseLineId, input.lineId),
            isNull(salesDocuments.voidedAt),
          ),
        );
      if (moving.length !== moveIds.length || moving.some((m) => !lockedSales.some((s) => s.id === m.documentId)))
        throw conflict();
    }

    // isSplittable が総重量が null でないことを確かめた
    const r = splitLine(original.grossQuantity!, input.grossQuantity!);
    const aux = splitAuxiliaries(original.auxiliaries, input.auxiliaries);
    const fieldErrors = { ...(r.ok ? {} : r.fieldErrors), ...(aux.ok ? {} : aux.fieldErrors) };
    if (!r.ok || !aux.ok) throw new BusinessError("invalid_input", INVALID_INPUT_MESSAGE, fieldErrors);

    save.lines.splice(
      index,
      1,
      { ...original, grossQuantity: r.rest, auxiliaries: aux.rest },
      {
        ...original,
        grossQuantity: r.part,
        id: null,
        quantity: input.quantity,
        unitPrice: input.unitPrice,
        memo: "",
        internalMemo: "",
        auxiliaries: aux.part,
      },
    );
    // 支払に入った仕入は上で拒んだので、締め直す支払は無い
    await savePurchase(userId, save, tx, { reclose: false });

    if (moveIds.length > 0) {
      const [added] = await tx
        .select({ id: purchaseLines.id })
        .from(purchaseLines)
        .where(and(eq(purchaseLines.documentId, input.documentId), eq(purchaseLines.lineNo, index + 2)));
      await tx
        .update(salesLineAllocations)
        .set({ purchaseLineId: added.id })
        .where(inArray(salesLineAllocations.id, moveIds));
      // 紐づけを移した販売に変更の版を足す（請求に入っていても金額は変わらないので通す）
      for (const { id, version: locked } of lockedSales) {
        const version = await bumpVersion(tx, salesDocuments, id, locked);
        await appendVersion(tx, "sales", id, version, "updated", await readSalesSnapshot(tx, id));
      }
    }
    return { id: input.documentId, version: input.version + 1 };
  });
}
