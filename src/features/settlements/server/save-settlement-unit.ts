// 責務: 請求／支払の保存（新規・編集）の 1 トランザクション（設計 §6.3・§6.7・§6.8）。伝票の所属と調整行を書き、締め直す
import "server-only";

import { and, asc, eq, inArray, sql } from "drizzle-orm";

import { needsRenumber, periodOf } from "@/core/document-number";
import { itemSpecLabel } from "@/core/list-query";
import type { DateOnly } from "@/core/primitives";
import { resolveRoundingMethod } from "@/core/money-rounding";
import type { Overpay } from "@/core/overpay";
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
  partnerLockedMessage,
  RENUMBER_REQUIRED_MESSAGE,
  SELECTION_CHANGED_MESSAGE,
  type SaveSettlementUnitInput,
} from "../rules/settlement-input";

import {
  closeSettlementUnit,
  memberOf,
  parseLayout,
  readAdjustments,
  readCashActivity,
  readPrintContent,
  readRoundingRules,
  withinYen,
} from "./close-settlement-unit";
import { lockSettlementScope, type SettlementScope } from "./settlement-scope";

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

/** 次の番号（発行日の年月で採番）。ロックの順は伝票の後・新しい請求／支払の前 */
async function nextUnitNumber(tx: Db, side: Side, issueDate: DateOnly): Promise<string> {
  const sequence = await allocateSequence(tx, side === "receivable" ? "invoice" : "payment", periodOf(issueDate));
  return formatUnitNumber(side, issueDate, sequence);
}

type UnitHeader = {
  partnerId: string;
  name: string;
  issueDate: DateOnly;
  transferDueDate: DateOnly | null;
  sealChoice: "round" | "square" | "none";
  memo: string | null;
  internalMemo: string | null;
};

/** 伝票の所属を before から after に付け替える。伝票の version は上げず、伝票の版も足さない（設計 §6.7） */
async function setMembership(tx: Db, side: Side, unitId: string, before: readonly string[], after: readonly string[]) {
  const removed = before.filter((d) => !after.includes(d));
  const added = after.filter((d) => !before.includes(d));
  const table = side === "receivable" ? salesDocuments : purchaseDocuments;
  if (removed.length > 0) await tx.update(table).set({ settlementUnitId: null }).where(inArray(table.id, removed));
  if (added.length > 0) await tx.update(table).set({ settlementUnitId: unitId }).where(inArray(table.id, added));
}

/** 新しい請求／支払: 採番 → 行を入れる → 伝票の所属を書く。締めない（呼び手が closeSettlementUnit(…, "created", { version: 1 })） */
export async function insertSettlementUnit(
  tx: Db,
  side: Side,
  header: UnitHeader,
  documentIds: readonly string[],
): Promise<{ id: string; unitNumber: string }> {
  const unitNumber = await nextUnitNumber(tx, side, header.issueDate);
  const [row] = await tx
    .insert(settlementUnits)
    .values({ ...header, unitNumber, side })
    .returning({ id: settlementUnits.id });
  await setMembership(tx, side, row.id, [], documentIds);
  return { id: row.id, unitNumber };
}

const sameSet = (a: readonly string[], b: readonly string[]) => {
  const s = new Set(a);
  return s.size === new Set(b).size && b.every((x) => s.has(x));
};

export async function saveSettlementUnit(
  userId: string,
  input: SaveSettlementUnitInput,
  db: Db = getDb(),
): Promise<{ id: string; unitNumber: string; version: number; overpay: Overpay | null }> {
  return runInTransaction(db, userId, async (tx) => {
    const { side } = input;

    // 1. 今の所属 ∪ 入れる伝票を行ロック（ID 昇順）
    const before = input.id === null ? [] : await readMemberIds(tx, side, input.id);
    const locked = await lockDocuments(tx, side, [...new Set([...before, ...input.documentIds])].sort());

    // 2. 既存はロックして版を上げてから、side と取り消しを確かめ、所属が読んだときのままか見る
    let existing: typeof settlementUnits.$inferSelect | null = null;
    let version = 1;
    let printBefore = null;
    let scope: SettlementScope | null = null;
    if (input.id !== null) {
      scope = await lockSettlementScope(tx, [input.id]);
      version = await bumpVersion(tx, settlementUnits, input.id, input.version ?? 0);
      [existing] = await tx.select().from(settlementUnits).where(eq(settlementUnits.id, input.id));
      if (existing.side !== side || existing.voidedAt !== null) throw notFound();
      if (!sameSet(before, await readMemberIds(tx, side, input.id))) throw conflict();
      printBefore = await readPrintContent(tx, input.id);
    }

    // 3. 有効な充当・相殺・繰越がある請求／支払は取引先を変えられない（前の取引先の入金が別の取引先に残る・相殺と繰越は取引先をまたげない。仮決定 11）。
    //    取引先を変えるときは詳細の候補と同じ条件（変えないなら役割を見ない。WinUI と同じ。設計 §4.1）。調整の品目は調整の区分の規格だけ、税率区分は存在するもの
    const partnerChanged = existing !== null && existing.partnerId !== input.partnerId;
    if (existing !== null && partnerChanged) {
      const a = await readCashActivity(tx, existing.id);
      if (a.allocations || a.offsets || a.carryovers)
        throw new BusinessError("rule_violation", partnerLockedMessage(side));
    }
    if (existing?.partnerId !== input.partnerId) {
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
    }

    // 4. 入れる伝票: 取り消していない・未所属かこの請求／支払・side の表にある・取引先が合う。
    //    今の所属は取引先を変える保存のときだけ見る（伝票の側で取引先を変えても請求／支払を保存できるように。F-055）
    const linePartner =
      side === "payable" ? await purchasesWithLinePartner(tx, input.documentIds, input.partnerId) : new Set<string>();
    for (const id of input.documentIds) {
      const d = locked.get(id);
      const ok =
        d !== undefined &&
        !d.voided &&
        d.assignable &&
        (d.unitId === null || d.unitId === input.id) &&
        ((!partnerChanged && input.id !== null && d.unitId === input.id) ||
          d.partnerId === input.partnerId ||
          linePartner.has(id));
      if (!ok) throw new BusinessError("rule_violation", SELECTION_CHANGED_MESSAGE);
    }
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

    // 5・6. header と伝票の所属。新規は採番して入れ、既存は発行日の年月が番号とずれたら付け直す（確認が要る）
    const header: UnitHeader = {
      partnerId: input.partnerId,
      name: input.name,
      issueDate: input.issueDate,
      transferDueDate: input.transferDueDate,
      sealChoice: input.sealChoice,
      memo: input.memo,
      internalMemo: input.internalMemo,
    };
    let id: string;
    let unitNumber: string;
    if (existing === null) {
      ({ id, unitNumber } = await insertSettlementUnit(tx, side, header, input.documentIds));
    } else {
      id = existing.id;
      unitNumber = existing.unitNumber;
      if (needsRenumber(unitNumber, input.issueDate)) {
        if (!input.renumberConfirmed) throw new BusinessError("rule_violation", RENUMBER_REQUIRED_MESSAGE);
        unitNumber = await nextUnitNumber(tx, side, input.issueDate);
      }
      await tx
        .update(settlementUnits)
        .set({ ...header, unitNumber, printLayout: pruneLayout(parseLayout(existing.printLayout), input.documentIds) })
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

    // 既存の所属の付け替え（新規は insertSettlementUnit が書いた）
    if (existing !== null) await setMembership(tx, side, id, before, input.documentIds);

    // 7. 締め直す
    const closed =
      scope === null
        ? await closeSettlementUnit(tx, id, "created", { version, scope: null })
        : await closeSettlementUnit(tx, id, "updated", { version, scope, printBefore });
    return { id, unitNumber, version: closed.version, overpay: closed.overpay };
  });
}
