// 責務: 仕入の保存（新規・編集）の 1 トランザクション（設計 §4.4）。直してよい仕入かの判定と版のスナップショットは削除からも使う
import "server-only";

import { and, asc, eq, inArray, notInArray, sql } from "drizzle-orm";

import { resolveRoundingMethod } from "@/core/money-rounding";
import type { Overpay } from "@/core/overpay";
import { NON_TAXABLE_TAX_CATEGORY_ID } from "@/core/tax-categories";
import { closeSettlementUnit } from "@/features/settlements";
import { getDb, type Db } from "@/platform/db/client";
import {
  auxiliaryQuantityTypes,
  itemCategories,
  items,
  partners,
  purchaseDocuments,
  purchaseDrafts,
  purchaseLineAuxiliaries,
  purchaseLines,
  roundingRules,
  specs,
  taxCategories,
  units,
} from "@/platform/db/schema";
import { BusinessError, notFound } from "@/platform/errors";
import { allocateSequence } from "@/platform/tx/number-sequence";
import { runInTransaction } from "@/platform/tx/run-in-transaction";
import { appendVersion, bumpVersion } from "@/platform/tx/version";

import { AMOUNT_TOO_LARGE_MESSAGE, lineAmount } from "@/core/document-amounts";
import { normalizeQuantities } from "../rules/purchase-amounts";
import { DRAFT_COMPLETED_MESSAGE } from "../rules/purchase-draft";
import { Decimal } from "@/core/decimal";
import { DECIMAL_MESSAGE } from "@/core/decimal-text";
import { lineQuantityError, VOIDED_MESSAGE, type SavePurchaseInput } from "../rules/purchase-input";
import { formatDocumentNumber, needsRenumber, periodOf } from "@/core/document-number";
import { fixedLinesRefusal } from "../rules/line-fix";
import { PurchaseSnapshot } from "../rules/version-snapshot";

import { deleteLinesGuarded, guardAllocatedLines } from "./line-allocations";
import { visibleSpec } from "./visible-spec";

export const RENUMBER_REQUIRED_MESSAGE = "番号の付け直しの確認が要ります";

const orNull = (s: string) => (s.trim() === "" ? null : s);

/** 明細金額。円の整数（int32）を越えるときは入力の誤りにする */
export function yenLineAmount(...args: Parameters<typeof lineAmount>): number | null {
  try {
    return lineAmount(...args);
  } catch (e) {
    if (e instanceof RangeError) throw new BusinessError("invalid_input", AMOUNT_TOO_LARGE_MESSAGE);
    throw e;
  }
}

/** 版を上げて（行をロックして）から、直してよい伝票か見る。別の種別（仕入と収穫）は見つからない扱い、取り消し済みは拒む。支払に入っていても通し、所属を返す（呼び手が締め直す） */
export async function lockEditablePurchase(
  tx: Db,
  id: string,
  expectedVersion: number,
  kind: "purchase" | "harvest" = "purchase",
) {
  const version = await bumpVersion(tx, purchaseDocuments, id, expectedVersion);
  const [doc] = await tx
    .select({
      kind: purchaseDocuments.kind,
      documentNumber: purchaseDocuments.documentNumber,
      roundingMethod: purchaseDocuments.roundingMethod,
      partnerId: purchaseDocuments.partnerId,
      voidedAt: purchaseDocuments.voidedAt,
      settlementUnitId: purchaseDocuments.settlementUnitId,
    })
    .from(purchaseDocuments)
    .where(eq(purchaseDocuments.id, id));
  if (doc.kind !== kind) throw notFound();
  if (doc.voidedAt !== null) throw new BusinessError("rule_violation", VOIDED_MESSAGE);
  return { ...doc, version };
}

/** 仕上げていない下書きを行ロックして読む。消えた・仕上げ済みは拒む */
export async function lockOpenDraft(tx: Db, id: string) {
  const [draft] = await tx.select().from(purchaseDrafts).where(eq(purchaseDrafts.id, id)).for("update");
  if (!draft || draft.completedPurchaseId !== null) throw new BusinessError("rule_violation", DRAFT_COMPLETED_MESSAGE);
  return draft;
}

/** 版の表に入れる今の中身。数量・単価は DB の十進数の文字列のまま */
export async function readPurchaseSnapshot(tx: Db, id: string): Promise<PurchaseSnapshot> {
  const [doc] = await tx.select().from(purchaseDocuments).where(eq(purchaseDocuments.id, id));
  const lines = await tx
    .select()
    .from(purchaseLines)
    .where(eq(purchaseLines.documentId, id))
    .orderBy(asc(purchaseLines.lineNo));
  const auxiliaries =
    lines.length === 0
      ? []
      : await tx
          .select()
          .from(purchaseLineAuxiliaries)
          .where(
            inArray(
              purchaseLineAuxiliaries.lineId,
              lines.map((l) => l.id),
            ),
          );
  // 余分な列（id・version・監査列など）は parse が落とす
  return PurchaseSnapshot.parse({
    ...doc,
    voidedAt: doc.voidedAt?.toISOString() ?? null,
    lines: lines.map((l) => ({
      ...l,
      fixedAt: l.fixedAt?.toISOString() ?? null,
      auxiliaries: auxiliaries.filter((a) => a.lineId === l.id),
    })),
  });
}

/**
 * 保存前の明細（区分つき）と、残す明細 id（重複は拒む）、保存済みの規格・付帯の種類（利用停止でも選べたままにする）。
 * 明細は ID の昇順で行ロックする（紐づけと確定を読む前。設計 2026-12-11 §4.6）
 */
export async function readStoredLines(tx: Db, documentId: string | null, inputLines: readonly { id: string | null }[]) {
  const oldLines =
    documentId === null
      ? []
      : await tx
          .select({
            id: purchaseLines.id,
            categoryId: items.categoryId,
            specId: purchaseLines.specId,
            taxCategoryId: purchaseLines.taxCategoryId,
            lineNo: purchaseLines.lineNo,
            partnerId: purchaseLines.partnerId,
            grossQuantity: purchaseLines.grossQuantity,
            quantity: purchaseLines.quantity,
            fixedAt: purchaseLines.fixedAt,
          })
          .from(purchaseLines)
          .innerJoin(specs, eq(specs.id, purchaseLines.specId))
          .innerJoin(items, eq(items.id, specs.itemId))
          .where(eq(purchaseLines.documentId, documentId))
          .orderBy(asc(purchaseLines.id))
          .for("update", { of: purchaseLines });
  const keptIds = inputLines.flatMap((l) => (l.id === null ? [] : [l.id]));
  if (new Set(keptIds).size !== keptIds.length) throw notFound();
  const storedTypeIds = new Set(
    oldLines.length === 0
      ? []
      : (
          await tx
            .select({ id: purchaseLineAuxiliaries.auxiliaryQuantityTypeId })
            .from(purchaseLineAuxiliaries)
            .where(
              inArray(
                purchaseLineAuxiliaries.lineId,
                oldLines.map((l) => l.id),
              ),
            )
        ).map((r) => r.id),
  );
  return { oldLines, keptIds, storedSpecIds: new Set(oldLines.map((l) => l.specId)), storedTypeIds };
}

const keyOf = (d: Decimal | string | null) =>
  d === null ? null : (typeof d === "string" ? Decimal.parse(d) : d).toKey();

/** 確定した明細の総重量・清算重量・規格・仕入先の変更と削除を拒む（単価・メモは通す。設計 2026-12-11 §4.1） */
export function guardFixedLines(
  oldLines: Awaited<ReturnType<typeof readStoredLines>>["oldLines"],
  next: {
    id: string | null;
    specId: string;
    partnerId: string;
    grossQuantity: Decimal | null;
    quantity: Decimal | null;
  }[],
) {
  const refusal = fixedLinesRefusal(
    oldLines.map((l) => ({
      ...l,
      fixed: l.fixedAt !== null,
      grossQuantity: keyOf(l.grossQuantity),
      quantity: keyOf(l.quantity),
    })),
    next.map((l) => ({ ...l, grossQuantity: keyOf(l.grossQuantity), quantity: keyOf(l.quantity) })),
  );
  if (refusal) throw new BusinessError("rule_violation", refusal);
}

type AuxiliaryType = { id: string; categoryId: string; name: string; unitName: string; isSuspended: boolean };

export async function readAuxiliaryTypes(
  tx: Db,
  inputLines: readonly { auxiliaries: readonly { typeId: string }[] }[],
): Promise<Map<string, AuxiliaryType>> {
  const typeIds = [...new Set(inputLines.flatMap((l) => l.auxiliaries.map((a) => a.typeId)))];
  const rows =
    typeIds.length === 0
      ? []
      : await tx
          .select({
            id: auxiliaryQuantityTypes.id,
            categoryId: auxiliaryQuantityTypes.itemCategoryId,
            name: auxiliaryQuantityTypes.name,
            unitName: units.name,
            isSuspended: auxiliaryQuantityTypes.isSuspended,
          })
          .from(auxiliaryQuantityTypes)
          .innerJoin(units, eq(units.id, auxiliaryQuantityTypes.unitId))
          .where(inArray(auxiliaryQuantityTypes.id, typeIds));
  return new Map(rows.map((t) => [t.id, t]));
}

/** 付帯は区分が付帯を使うときだけ（後からオフにしたら保存済みの種類だけ）、種類は 1 明細に 1 つ、その区分の種類だけ */
export function checkAuxiliaries<Q>(
  auxiliaries: readonly { typeId: string; quantity: Q }[],
  category: { categoryId: string; allowsAuxiliaryQuantity: boolean },
  auxType: Map<string, AuxiliaryType>,
  storedTypeIds: Set<string>,
): { type: AuxiliaryType; quantity: Q }[] {
  if (auxiliaries.some((a) => !category.allowsAuxiliaryQuantity && !storedTypeIds.has(a.typeId))) throw notFound();
  if (new Set(auxiliaries.map((a) => a.typeId)).size !== auxiliaries.length) throw notFound();
  return auxiliaries.map((a) => {
    const type = auxType.get(a.typeId);
    if (!type || type.categoryId !== category.categoryId) throw notFound();
    if (type.isSuspended && !storedTypeIds.has(type.id)) throw notFound();
    return { type, quantity: a.quantity };
  });
}

type LineValues = Omit<typeof purchaseLines.$inferInsert, "documentId" | "lineNo">;

/** 明細を入力の並びで書き直す（残さない明細は消し、line_no は 1 から）。付帯は明細ごとに入れ直す */
export async function replaceLines(
  tx: Db,
  documentId: string,
  keptIds: string[],
  lines: {
    id: string | null;
    values: LineValues;
    auxiliaries: { type: AuxiliaryType; quantity: { toString(): string } }[];
  }[],
) {
  await deleteLinesGuarded(
    tx,
    and(
      eq(purchaseLines.documentId, documentId),
      keptIds.length === 0 ? undefined : notInArray(purchaseLines.id, keptIds),
    ),
  );
  // 並べ替えで (document_id, line_no) の一意が途中でぶつからないよう、残す行の番号をいったん負にする
  await tx
    .update(purchaseLines)
    .set({ lineNo: sql`-${purchaseLines.lineNo}` })
    .where(eq(purchaseLines.documentId, documentId));

  for (const [i, line] of lines.entries()) {
    const values = { ...line.values, documentId, lineNo: i + 1 };
    let lineId = line.id;
    if (lineId === null) {
      const [row] = await tx.insert(purchaseLines).values(values).returning({ id: purchaseLines.id });
      lineId = row.id;
    } else {
      await tx.update(purchaseLines).set(values).where(eq(purchaseLines.id, lineId));
      await tx.delete(purchaseLineAuxiliaries).where(eq(purchaseLineAuxiliaries.lineId, lineId));
    }
    if (line.auxiliaries.length > 0) {
      // 名前と単位は保存の時点のものを写す（Q-061）
      await tx.insert(purchaseLineAuxiliaries).values(
        line.auxiliaries.map((a) => ({
          lineId,
          auxiliaryQuantityTypeId: a.type.id,
          name: a.type.name,
          unitName: a.type.unitName,
          quantity: a.quantity.toString(),
        })),
      );
    }
  }
}

/** reclose: false は振り分けだけ（印字の金額が変わらないので支払を締め直さない。設計 §6.5） */
export async function savePurchase(
  userId: string,
  input: SavePurchaseInput,
  db: Db = getDb(),
  opts: { reclose?: boolean } = {},
): Promise<{ id: string; documentNumber: string; overpay: Overpay | null }> {
  return runInTransaction(db, userId, async (tx) => {
    // 下書きは新規の仕入にだけ、同じ区分で。先にロックし、同時に仕上げた 2 つ目はここで止まる
    const draft = input.draftId ? await lockOpenDraft(tx, input.draftId) : null;
    if (draft && (input.id !== null || draft.categoryId !== input.categoryId)) throw notFound();
    // 既存で版が無い入力は、どの版とも合わないので競合になる
    const existing = input.id === null ? null : await lockEditablePurchase(tx, input.id, input.version ?? 0);

    // 既存の明細は自分の区分のまま、新しい明細は一覧の区分。他の仕入の明細 id は見つからない
    const { oldLines, keptIds, storedSpecIds, storedTypeIds } = await readStoredLines(tx, input.id, input.lines);
    const oldCategory = new Map(oldLines.map((l) => [l.id, l.categoryId]));
    const storedTaxIds = new Set(oldLines.map((l) => l.taxCategoryId));

    // 一覧の区分: 新規は入口に出る区分、既存はその区分の明細を持つこと（getPurchaseForm と同じ）
    if (existing) {
      if (!oldLines.some((l) => l.categoryId === input.categoryId)) throw notFound();
    } else {
      const [listed] = await tx
        .select({ id: itemCategories.id })
        .from(itemCategories)
        .where(
          and(
            eq(itemCategories.id, input.categoryId),
            eq(itemCategories.isSuspended, false),
            eq(itemCategories.allowsSettlementAdjustment, false),
          ),
        );
      if (!listed) throw notFound();
    }

    // 仕入先でなくなった・利用停止の取引先も、今の仕入の仕入先なら選べたまま（画面の選択肢と同じ）
    const [partner] = await tx
      .select({ isSupplier: partners.isSupplier, isSuspended: partners.isSuspended })
      .from(partners)
      .where(and(eq(partners.id, input.partnerId), eq(partners.isSystemCompany, false)));
    const selectable = partner && partner.isSupplier && !partner.isSuspended;
    if (!partner || (!selectable && input.partnerId !== existing?.partnerId)) throw notFound();

    // 区分の値は入力を信じず DB から引く
    const specRows = await tx
      .select({
        id: specs.id,
        categoryId: itemCategories.id,
        pricingMode: itemCategories.pricingMode,
        defaultTaxCategoryId: itemCategories.defaultTaxCategoryId,
        allowsAuxiliaryQuantity: itemCategories.allowsAuxiliaryQuantity,
        // 画面が出さない規格（停止中、規格を使う区分の裏の規格、使わない区分の表の規格）。getPurchaseForm と同じ
        hidden: sql<boolean>`${specs.isSuspended} OR ${items.isSuspended} OR ${itemCategories.isSuspended} OR NOT (${visibleSpec})`,
      })
      .from(specs)
      .innerJoin(items, eq(items.id, specs.itemId))
      .innerJoin(itemCategories, eq(itemCategories.id, items.categoryId))
      .where(inArray(specs.id, [...new Set(input.lines.map((l) => l.specId))]));
    const specCategory = new Map(specRows.map((r) => [r.id, r]));

    const taxRows = await tx
      .select({ id: taxCategories.id, isSuspended: taxCategories.isSuspended })
      .from(taxCategories)
      .where(inArray(taxCategories.id, [...new Set(input.lines.map((l) => l.taxCategoryId))]));
    const taxSuspended = new Map(taxRows.map((t) => [t.id, t.isSuspended]));

    const auxType = await readAuxiliaryTypes(tx, input.lines);

    const lines = input.lines.map((line) => {
      const category = specCategory.get(line.specId);
      const expected = line.id === null ? input.categoryId : oldCategory.get(line.id);
      if (!category || category.categoryId !== expected) throw notFound();
      if (category.hidden && !storedSpecIds.has(line.specId)) throw notFound();
      // 税率区分: 無ければ拒む。停止中は、保存済み・非課税・区分の既定（画面が既定で入れる）だけ通す
      const taxStopped = taxSuspended.get(line.taxCategoryId);
      const taxKept =
        storedTaxIds.has(line.taxCategoryId) ||
        line.taxCategoryId === NON_TAXABLE_TAX_CATEGORY_ID ||
        line.taxCategoryId === category.defaultTaxCategoryId;
      if (taxStopped === undefined || (taxStopped && !taxKept)) throw notFound();
      const error = lineQuantityError(category, line);
      if (error) throw new BusinessError("invalid_input", error);
      const { unitPrice } = line;
      if (unitPrice === null) throw new BusinessError("invalid_input", DECIMAL_MESSAGE);
      const auxiliaries = checkAuxiliaries(line.auxiliaries, category, auxType, storedTypeIds);
      return { line, unitPrice, quantities: normalizeQuantities(category, line), auxiliaries };
    });
    guardFixedLines(
      oldLines,
      lines.map(({ line, quantities }) => ({
        id: line.id,
        specId: line.specId,
        partnerId: input.partnerId,
        ...quantities,
      })),
    );
    await guardAllocatedLines(tx, oldLines, input.lines);

    const roundingMethod =
      existing?.roundingMethod ??
      resolveRoundingMethod(
        await tx
          .select({
            target: roundingRules.target,
            effectiveFrom: roundingRules.effectiveFrom,
            method: roundingRules.method,
          })
          .from(roundingRules)
          .where(eq(roundingRules.target, "payable")),
        "payable",
        input.purchaseDate,
      );

    let documentNumber = existing?.documentNumber;
    if (documentNumber === undefined || needsRenumber(documentNumber, input.purchaseDate)) {
      if (existing && !input.renumberConfirmed) throw new BusinessError("rule_violation", RENUMBER_REQUIRED_MESSAGE);
      const sequence = await allocateSequence(tx, "purchase", periodOf(input.purchaseDate));
      documentNumber = formatDocumentNumber("P", input.purchaseDate, sequence);
    }

    const header = {
      documentNumber,
      purchaseDate: input.purchaseDate,
      deliveryDate: input.deliveryDate,
      partnerId: input.partnerId,
      memo: orNull(input.memo),
      internalMemo: orNull(input.internalMemo),
    };
    let id = input.id;
    if (id === null) {
      const [row] = await tx
        .insert(purchaseDocuments)
        .values({ ...header, kind: "purchase", roundingMethod })
        .returning({ id: purchaseDocuments.id });
      id = row.id;
    } else {
      await tx.update(purchaseDocuments).set(header).where(eq(purchaseDocuments.id, id));
    }

    await replaceLines(
      tx,
      id,
      keptIds,
      lines.map(({ line, unitPrice, quantities: q, auxiliaries }) => ({
        id: line.id,
        auxiliaries,
        values: {
          specId: line.specId,
          partnerId: input.partnerId,
          grossQuantity: q.grossQuantity?.toString() ?? null,
          quantity: q.quantity?.toString() ?? null,
          unitPrice: unitPrice.toString(),
          unitPriceTaxMode: line.unitPriceTaxMode,
          taxCategoryId: line.taxCategoryId,
          lineAmount: yenLineAmount(q.quantity, unitPrice, roundingMethod),
          memo: orNull(line.memo),
          internalMemo: orNull(line.internalMemo),
        },
      })),
    );

    await appendVersion(
      tx,
      "purchase",
      id,
      existing?.version ?? 1,
      existing ? "updated" : "created",
      await readPurchaseSnapshot(tx, id),
    );
    // 支払に入っていれば同じトランザクションで締め直す（ロックの順の最後。設計 §6.5・§6.8）
    const overpay =
      existing?.settlementUnitId && opts.reclose !== false
        ? (await closeSettlementUnit(tx, existing.settlementUnitId, "reclosed")).overpay
        : null;
    if (draft) {
      await tx
        .update(purchaseDrafts)
        .set({ completedPurchaseId: id, completedAt: sql`now()` })
        .where(eq(purchaseDrafts.id, draft.id));
    }
    return { id, documentNumber, overpay };
  });
}
