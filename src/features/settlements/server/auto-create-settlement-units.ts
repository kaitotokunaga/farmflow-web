// 責務: 請求／支払の自動作成の 1 トランザクション（設計 §7）。期間の未算入の伝票をロックし、選んだ取引先・区分で束ね、取引先ごとに作って締める。
//       importCarryovers なら同じ取引先の未解消の差額を繰越として取り込む（設計 §4.6・§5.5、Scn S9、仮決定 32）
import "server-only";

import { and, asc, eq, gt, inArray, isNull, lt, notExists, sql } from "drizzle-orm";

import type { DateOnly } from "@/core/primitives";
import { getDb, type Db } from "@/platform/db/client";
import { carryovers, items, partners, settlementUnits, specs } from "@/platform/db/schema";
import { runInTransaction } from "@/platform/tx/run-in-transaction";

import { autoCreateName, bundleForAutoCreate, type AutoCreateInput, type PendingDocument } from "../rules/auto-create";
import { compareCarryoverSources, isCarryoverCandidate } from "../rules/carryover";
import { DEFAULT_SEAL_CHOICE, normalizeTransferDueDate } from "../rules/settlement-input";

import { liveDifference, readCarryoverLinks } from "./carryovers";
import { hasUnconfirmedLine } from "./cash-state";
import { closeSettlementUnit } from "./close-settlement-unit";
import { pendingDocumentsWhere, SIDES } from "./pending-close";
import { rebalanceAndWrite, rebalanceScope } from "./rebalance";
import { insertSettlementUnit } from "./save-settlement-unit";
import { lockSettlementScope, type SettlementScope } from "./settlement-scope";

export async function autoCreateSettlementUnits(
  userId: string,
  input: AutoCreateInput,
  today: DateOnly,
  db: Db = getDb(),
): Promise<{ createdCount: number; importedCount: number }> {
  return runInTransaction(db, userId, async (tx) => {
    const { side, from, to, selections } = input;
    const t = SIDES[side];

    // 1. 未算入の伝票をその side の表だけで ID 昇順に行ロック（ロックの順: 伝票 → 請求／支払（元）→ 番号 → 新しい請求／支払）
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
    if (ids.length === 0) return { createdCount: 0, importedCount: 0 };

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

    const bundles = bundleForAutoCreate(pending, selections);

    // 3. 繰越の元の候補をロックの前に列で読み、全部の束の分を 1 回でロックする（ロックの順: 伝票 → 請求／支払 → 番号 → 新しい請求／支払）
    const candidateIds =
      input.importCarryovers && bundles.length > 0
        ? (
            await tx
              .select({ id: settlementUnits.id })
              .from(settlementUnits)
              .where(
                and(
                  inArray(
                    settlementUnits.partnerId,
                    bundles.map((b) => b.partnerId),
                  ),
                  eq(settlementUnits.side, side),
                  isNull(settlementUnits.voidedAt),
                  lt(settlementUnits.issueDate, today),
                  gt(settlementUnits.difference, 0),
                  notExists(
                    tx
                      .select({ id: carryovers.id })
                      .from(carryovers)
                      .where(and(eq(carryovers.fromUnitId, settlementUnits.id), eq(carryovers.cancelled, false))),
                  ),
                ),
              )
          ).map((r) => r.id)
        : [];
    let scope: SettlementScope | null = null;
    let sources: {
      id: string;
      side: typeof side;
      partnerId: string;
      issueDate: DateOnly;
      unitNumber: string;
      voidedAt: Date | null;
    }[] = [];
    if (candidateIds.length > 0) {
      scope = await lockSettlementScope(tx, candidateIds);
      sources = (
        await tx
          .select({
            id: settlementUnits.id,
            side: settlementUnits.side,
            partnerId: settlementUnits.partnerId,
            issueDate: settlementUnits.issueDate,
            unitNumber: settlementUnits.unitNumber,
            voidedAt: settlementUnits.voidedAt,
          })
          .from(settlementUnits)
          .where(inArray(settlementUnits.id, candidateIds))
      ).sort(compareCarryoverSources);
    }
    const imported: string[] = [];

    // 4. 束ごとに作り、その取引先の元を 1 件ずつ取り込んでから締める（途中の誤りはそのまま投げ、全部を戻す）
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
      const dest = { id, side, partnerId: b.partnerId, issueDate: today };
      for (const src of sources.filter((s) => s.partnerId === b.partnerId)) {
        // 前の元の繰越で成分の相殺上限が変わるので、元ごとに再充当してから差額を読む（import-carryovers.ts と同じ）
        await rebalanceScope(tx, scope!);
        const candidate = {
          ...src,
          voided: src.voidedAt !== null,
          amountUnconfirmed: src.side === "payable" && (await hasUnconfirmedLine(tx, src.id)),
          difference: await liveDifference(tx, scope!, src.id),
        };
        const links = await readCarryoverLinks(tx, { partnerId: b.partnerId, side });
        // ロックの後にもう候補でない元は取り込まず、数えない（仮決定 32）
        if (!isCarryoverCandidate(dest, candidate, links)) continue;
        await tx.insert(carryovers).values({
          partnerId: b.partnerId,
          side,
          fromUnitId: src.id,
          toUnitId: id,
          amount: candidate.difference,
          carryoverDate: today,
          createdAt: sql`clock_timestamp()`,
        });
        imported.push(src.id);
      }
      // 新しい行はトークンに入れない。繰越を足してから締めると、readCloseSources が繰越を読む
      await closeSettlementUnit(tx, id, "created", { version: 1, scope: null });
    }
    // 取り込んだ元が 0 件でも、ループの rebalanceScope が積んだ世代に列を揃える
    if (scope) await rebalanceAndWrite(tx, scope, { operatedUnitId: null, keepDeliveryOf: imported });
    return { createdCount: bundles.length, importedCount: imported.length };
  });
}
