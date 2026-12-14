// 責務: 請求／支払の自動作成の 1 トランザクション（設計 §7）。期間の未算入の伝票をロックし、選んだ取引先・区分で束ね、取引先ごとに作って締める
import "server-only";

import { asc, eq, inArray } from "drizzle-orm";

import type { DateOnly } from "@/core/primitives";
import { getDb, type Db } from "@/platform/db/client";
import {
  items,
  partners,
  purchaseDocuments,
  purchaseLines,
  salesDocuments,
  salesLines,
  specs,
} from "@/platform/db/schema";
import { runInTransaction } from "@/platform/tx/run-in-transaction";

import { autoCreateName, bundleForAutoCreate, type AutoCreateInput, type PendingDocument } from "../rules/auto-create";
import { DEFAULT_SEAL_CHOICE, normalizeTransferDueDate } from "../rules/settlement-input";

import { closeSettlementUnit } from "./close-settlement-unit";
import { pendingDocumentsWhere } from "./pending-close";
import { insertSettlementUnit } from "./save-settlement-unit";

const SIDES = {
  receivable: {
    doc: salesDocuments,
    line: salesLines,
    date: salesDocuments.salesDate,
    partnerId: salesDocuments.customerId,
  },
  payable: {
    doc: purchaseDocuments,
    line: purchaseLines,
    date: purchaseDocuments.purchaseDate,
    partnerId: purchaseDocuments.partnerId,
  },
};

export async function autoCreateSettlementUnits(
  userId: string,
  input: AutoCreateInput,
  today: DateOnly,
  db: Db = getDb(),
): Promise<{ createdCount: number }> {
  return runInTransaction(db, userId, async (tx) => {
    const { side, from, to, selections } = input;
    const t = SIDES[side];

    // 1. 未算入の伝票をその side の表だけで ID 昇順に行ロック（ロックの順: 伝票 → 番号 → 新しい請求／支払）
    const ids = (
      await tx
        .select({ id: t.doc.id })
        .from(t.doc)
        .where(
          pendingDocumentsWhere(
            side,
            { from, to },
            selections.map((s) => s.partnerId),
          ),
        )
        .orderBy(asc(t.doc.id))
        .for("update")
    ).map((r) => r.id);
    if (ids.length === 0) return { createdCount: 0 };

    // 2. ロックの後に、日付・今の取引先名・明細の区分を読む
    const docs = await tx
      .select({ id: t.doc.id, date: t.date, partnerId: partners.id, partnerName: partners.name })
      .from(t.doc)
      .innerJoin(partners, eq(partners.id, t.partnerId))
      .where(inArray(t.doc.id, ids));
    const cats = await tx
      .selectDistinct({ id: t.line.documentId, categoryId: items.categoryId })
      .from(t.line)
      .innerJoin(specs, eq(specs.id, t.line.specId))
      .innerJoin(items, eq(items.id, specs.itemId))
      .where(inArray(t.line.documentId, ids));
    const catsOf = Map.groupBy(cats, (c) => c.id);
    const pending: PendingDocument[] = docs.map((d) => ({
      ...d,
      categoryIds: (catsOf.get(d.id) ?? []).map((c) => c.categoryId),
    }));

    // 3. 束ごとに作って締める（途中の誤りはそのまま投げ、全部を戻す）
    const bundles = bundleForAutoCreate(pending, selections);
    for (const b of bundles) {
      const { id } = await insertSettlementUnit(
        tx,
        side,
        {
          partnerId: b.partnerId,
          name: autoCreateName(side, b.partnerName, from, to),
          issueDate: today,
          transferDueDate: normalizeTransferDueDate(side, today, null),
          sealChoice: DEFAULT_SEAL_CHOICE,
          memo: null,
          internalMemo: null,
        },
        b.documentIds,
      );
      await closeSettlementUnit(tx, id, "created", { version: 1 });
    }
    return { createdCount: bundles.length };
  });
}
