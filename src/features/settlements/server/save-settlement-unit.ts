// 責務: 請求／支払の保存（新規・編集）の 1 トランザクション（設計 §6.3・§6.7・§6.8）。伝票の所属と調整行を書き、締め直す
import "server-only";

import { and, asc, eq, inArray, sql } from "drizzle-orm";

import { needsRenumber, periodOf } from "@/core/document-number";
import { itemSpecLabel } from "@/core/list-query";
import { resolveRoundingMethod } from "@/core/money-rounding";
import { getDb, type Db } from "@/platform/db/client";
import {
  itemCategories,
  items,
  partners,
  purchaseDocuments,
  purchaseLines,
  salesDocuments,
  settlementAdjustmentLines,
  settlementUnits,
  specs,
  taxCategories,
  units,
} from "@/platform/db/schema";
import { BusinessError, conflict, notFound } from "@/platform/errors";
import { allocateSequence } from "@/platform/tx/number-sequence";
import { runInTransaction } from "@/platform/tx/run-in-transaction";
import { bumpVersion } from "@/platform/tx/version";

import { pruneLayout } from "../rules/print-layout";
import { formatUnitNumber, type Side } from "../rules/settlement-close";
import {
  editedAdjustmentAmount,
  RENUMBER_REQUIRED_MESSAGE,
  SELECTION_CHANGED_MESSAGE,
  type SaveSettlementUnitInput,
} from "../rules/settlement-input";

import {
  closeSettlementUnit,
  memberOf,
  parseLayout,
  readAdjustments,
  readPrintContent,
  readRoundingRules,
  withinYen,
} from "./close-settlement-unit";

/** 今の所属の伝票 ID */
export async function readMemberIds(tx: Db, side: Side, unitId: string): Promise<string[]> {
  const table = side === "receivable" ? salesDocuments : purchaseDocuments;
  const rows = await tx.select({ id: table.id }).from(table).where(memberOf(side, unitId));
  return rows.map((r) => r.id);
}

/** 伝票を ID の昇順で行ロックして読む（設計 §6.8 の順: 伝票 → 請求／支払）。side と違う表の ID は見つからない */
export async function lockDocuments(tx: Db, side: Side, ids: readonly string[]) {
  if (ids.length === 0) return new Map<string, LockedDocument>();
  const rows: LockedDocument[] =
    side === "receivable"
      ? await tx
          .select({
            id: salesDocuments.id,
            unitId: salesDocuments.settlementUnitId,
            voided: sql<boolean>`${salesDocuments.voidedAt} IS NOT NULL`,
            partnerId: salesDocuments.customerId,
            assignable: sql<boolean>`true`,
          })
          .from(salesDocuments)
          .where(inArray(salesDocuments.id, [...ids]))
          .orderBy(asc(salesDocuments.id))
          .for("update")
      : await tx
          .select({
            id: purchaseDocuments.id,
            unitId: purchaseDocuments.settlementUnitId,
            voided: sql<boolean>`${purchaseDocuments.voidedAt} IS NOT NULL`,
            partnerId: purchaseDocuments.partnerId,
            // 支払に入るのは種別が仕入だけ（収穫は入らない）
            assignable: sql<boolean>`${purchaseDocuments.kind} = 'purchase'`,
          })
          .from(purchaseDocuments)
          .where(inArray(purchaseDocuments.id, [...ids]))
          .orderBy(asc(purchaseDocuments.id))
          .for("update");
  return new Map(rows.map((r) => [r.id, r]));
}
type LockedDocument = {
  id: string;
  unitId: string | null;
  voided: boolean;
  partnerId: string | null;
  assignable: boolean;
};

/** 明細のどれかの仕入先が partnerId の仕入（支払は伝票の仕入先か明細の仕入先が合えば入る） */
async function purchasesWithLinePartner(tx: Db, ids: readonly string[], partnerId: string): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const rows = await tx
    .selectDistinct({ id: purchaseLines.documentId })
    .from(purchaseLines)
    .where(and(inArray(purchaseLines.documentId, [...ids]), eq(purchaseLines.partnerId, partnerId)));
  return new Set(rows.map((r) => r.id));
}

const sameSet = (a: readonly string[], b: readonly string[]) => {
  const s = new Set(a);
  return s.size === new Set(b).size && b.every((x) => s.has(x));
};

export async function saveSettlementUnit(
  userId: string,
  input: SaveSettlementUnitInput,
  db: Db = getDb(),
): Promise<{ id: string; unitNumber: string; version: number }> {
  return runInTransaction(db, userId, async (tx) => {
    const { side } = input;

    // 1. 今の所属 ∪ 入れる伝票を行ロック（ID 昇順）
    const before = input.id === null ? [] : await readMemberIds(tx, side, input.id);
    const locked = await lockDocuments(tx, side, [...new Set([...before, ...input.documentIds])].sort());

    // 2. 既存は版を上げてから（行ロック）、side と取り消しを確かめ、所属が読んだときのままか見る
    let existing: typeof settlementUnits.$inferSelect | null = null;
    let version = 1;
    let printBefore = null;
    if (input.id !== null) {
      version = await bumpVersion(tx, settlementUnits, input.id, input.version ?? 0);
      [existing] = await tx.select().from(settlementUnits).where(eq(settlementUnits.id, input.id));
      if (existing.side !== side || existing.voidedAt !== null) throw notFound();
      if (!sameSet(before, await readMemberIds(tx, side, input.id))) throw conflict();
      printBefore = await readPrintContent(tx, input.id);
    }

    // 3. 入れる伝票: 取り消していない・未所属かこの請求／支払・side の表にある・取引先が合う（今の所属は取引先を見ない）
    const linePartner =
      side === "payable" ? await purchasesWithLinePartner(tx, input.documentIds, input.partnerId) : new Set<string>();
    for (const id of input.documentIds) {
      const d = locked.get(id);
      const ok =
        d !== undefined &&
        !d.voided &&
        d.assignable &&
        (d.unitId === null || d.unitId === input.id) &&
        ((input.id !== null && d.unitId === input.id) || d.partnerId === input.partnerId || linePartner.has(id));
      if (!ok) throw new BusinessError("rule_violation", SELECTION_CHANGED_MESSAGE);
    }

    // 4. 取引先は詳細の候補と同じ条件。調整の品目は調整の区分の規格だけ、税率区分は存在するもの
    const [partner] = await tx
      .select({ id: partners.id })
      .from(partners)
      .where(
        and(
          eq(partners.id, input.partnerId),
          eq(partners.isSystemCompany, false),
          side === "receivable" ? eq(partners.isCustomer, true) : eq(partners.isSupplier, true),
        ),
      );
    if (!partner) throw notFound();
    const specIds = [...new Set(input.adjustments.flatMap((a) => (a.specId === null ? [] : [a.specId])))];
    const specRows =
      specIds.length === 0
        ? []
        : await tx
            .select({
              id: specs.id,
              itemName: items.name,
              specName: sql<string | null>`CASE WHEN ${specs.isBase} THEN NULL ELSE ${specs.name} END`,
              measureUnitId: items.unitId,
              unitName: units.name,
            })
            .from(specs)
            .innerJoin(items, eq(items.id, specs.itemId))
            .innerJoin(itemCategories, eq(itemCategories.id, items.categoryId))
            .innerJoin(units, eq(units.id, items.unitId))
            .where(and(inArray(specs.id, specIds), eq(itemCategories.allowsSettlementAdjustment, true)));
    const specOf = new Map(specRows.map((s) => [s.id, s]));
    const taxIds = [...new Set(input.adjustments.map((a) => a.taxCategoryId))];
    const taxRows =
      taxIds.length === 0
        ? []
        : await tx.select({ id: taxCategories.id }).from(taxCategories).where(inArray(taxCategories.id, taxIds));
    if (specRows.length !== specIds.length || taxRows.length !== taxIds.length) throw notFound();

    // 5. 番号: 新規か、発行日の年月が番号とずれたら付け直す（既存は確認が要る）
    let unitNumber = existing?.unitNumber;
    if (unitNumber === undefined || needsRenumber(unitNumber, input.issueDate)) {
      if (existing && !input.renumberConfirmed) throw new BusinessError("rule_violation", RENUMBER_REQUIRED_MESSAGE);
      const sequence = await allocateSequence(
        tx,
        side === "receivable" ? "invoice" : "payment",
        periodOf(input.issueDate),
      );
      unitNumber = formatUnitNumber(side, input.issueDate, sequence);
    }

    // 6. header・調整行・伝票の所属
    const header = {
      unitNumber,
      partnerId: input.partnerId,
      name: input.name,
      issueDate: input.issueDate,
      transferDueDate: input.transferDueDate,
      sealChoice: input.sealChoice,
      memo: input.memo,
      internalMemo: input.internalMemo,
    };
    let id: string;
    if (existing === null) {
      const [row] = await tx
        .insert(settlementUnits)
        .values({ ...header, side })
        .returning({ id: settlementUnits.id });
      id = row.id;
    } else {
      id = existing.id;
      await tx
        .update(settlementUnits)
        .set({ ...header, printLayout: pruneLayout(parseLayout(existing.printLayout), input.documentIds) })
        .where(eq(settlementUnits.id, id));
    }

    // 調整行の金額は editedAdjustmentAmount（画面の入力中と同じ判定）。別の請求／支払の行 id は見つからない
    const stored = new Map((existing === null ? [] : await readAdjustments(tx, id)).map((s) => [s.id, s]));
    const inputIds = input.adjustments.flatMap((a) => (a.id === null ? [] : [a.id]));
    if (new Set(inputIds).size !== inputIds.length || inputIds.some((x) => !stored.has(x))) throw notFound();
    // 品目の無い保存済みの行（spec_id NULL）は保存済みの名前・単位のまま（WinUI ToDomainLine の SnapshotName）
    const storedUnits = new Map(
      (existing === null
        ? []
        : await tx
            .select({ id: settlementAdjustmentLines.id, measureUnitId: settlementAdjustmentLines.measureUnitId })
            .from(settlementAdjustmentLines)
            .where(eq(settlementAdjustmentLines.unitId, id))
      ).map((r) => [r.id, r.measureUnitId]),
    );
    const method = resolveRoundingMethod(await readRoundingRules(tx, side), side, input.issueDate);
    const lines = input.adjustments.map((a, i) => {
      const s = a.id === null ? undefined : stored.get(a.id);
      const spec = a.specId === null ? null : specOf.get(a.specId)!;
      // 品目の無い新しい行は入力の検証で止まるので、ここに来るのは保存済みの行だけ
      if (spec === null && s === undefined) throw notFound();
      return {
        unitId: id,
        lineNo: i + 1,
        specId: a.specId,
        name: spec ? itemSpecLabel(spec.itemName, spec.specName) : s!.name,
        quantity: a.quantity.toString(),
        measureUnitId: spec ? spec.measureUnitId : (storedUnits.get(a.id!) ?? null),
        unitName: spec ? spec.unitName : s!.unitName,
        unitPrice: a.unitPrice.toString(),
        unitPriceTaxMode: a.unitPriceTaxMode,
        taxCategoryId: a.taxCategoryId,
        memo: null,
        ...withinYen(() => editedAdjustmentAmount(a, s ?? null, method)),
      };
    });
    await tx.delete(settlementAdjustmentLines).where(eq(settlementAdjustmentLines.unitId, id));
    if (lines.length > 0) await tx.insert(settlementAdjustmentLines).values(lines);

    // 伝票の version は上げず、伝票の版も足さない（設計 §6.7）
    const removed = before.filter((d) => !input.documentIds.includes(d));
    const added = input.documentIds.filter((d) => !before.includes(d));
    const table = side === "receivable" ? salesDocuments : purchaseDocuments;
    if (removed.length > 0) await tx.update(table).set({ settlementUnitId: null }).where(inArray(table.id, removed));
    if (added.length > 0) await tx.update(table).set({ settlementUnitId: id }).where(inArray(table.id, added));

    // 7. 締め直す
    const closed = await closeSettlementUnit(tx, id, existing ? "updated" : "created", { version, printBefore });
    return { id, unitNumber, version: closed.version };
  });
}
