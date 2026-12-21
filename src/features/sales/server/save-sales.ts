// 責務: 販売の保存（新規・編集）の 1 トランザクション（設計 §5.5）。直してよい販売かの判定と版のスナップショットは取消・出荷の切替からも使う
import "server-only";

import { and, asc, eq, inArray, notInArray, sql } from "drizzle-orm";

import { AMOUNT_TOO_LARGE_MESSAGE } from "@/core/document-amounts";
import { formatDocumentNumber, needsRenumber, periodOf } from "@/core/document-number";
import { Decimal } from "@/core/decimal";
import { resolveRoundingMethod, type RoundingMethod } from "@/core/money-rounding";
import type { Overpay } from "@/core/overpay";
import { NON_TAXABLE_TAX_CATEGORY_ID } from "@/core/tax-categories";
import { closeSettlementUnit } from "@/features/settlements";
import { getDb, type Db } from "@/platform/db/client";
import {
  auxiliaryQuantityTypes,
  inventoryBalances,
  itemCategories,
  items,
  partners,
  purchaseDocuments,
  purchaseLines,
  roundingRules,
  salesDocuments,
  salesLineAllocations,
  salesLineAuxiliaries,
  salesLines,
  salesOrders,
  specs,
  surchargeTypes,
  taxCategories,
  units,
} from "@/platform/db/schema";
import { BusinessError, INVALID_INPUT_MESSAGE, notFound } from "@/platform/errors";
import { allocateSequence } from "@/platform/tx/number-sequence";
import { runInTransaction } from "@/platform/tx/run-in-transaction";
import { appendVersion, bumpVersion } from "@/platform/tx/version";

import { salesLineAmount, salesSurchargeAmount } from "../rules/sales-amounts";
import { changedFixedAllocation } from "../rules/allocation";
import {
  ALLOCATION_FIXED_MESSAGE,
  ALLOCATION_SPEC_MISMATCH_MESSAGE,
  ALLOCATION_VOIDED_MESSAGE,
  fixedAllocationMessage,
  ORDER_CUSTOMER_MISMATCH_MESSAGE,
  RENUMBER_REQUIRED_MESSAGE,
  SALES_VOIDED_MESSAGE,
  salesLineIssues,
  type SaveSalesInput,
  SHORTAGE_CONFIRM_REQUIRED_MESSAGE,
} from "../rules/sales-input";
import { lineStockForecasts, stockUses, type StockUse } from "../rules/stock-forecast";
import { SalesSnapshot } from "../rules/version-snapshot";
import { lockOpenOrder } from "./sales-orders";

export { RENUMBER_REQUIRED_MESSAGE, SHORTAGE_CONFIRM_REQUIRED_MESSAGE };

const orNull = (s: string) => (s.trim() === "" ? null : s);
const dec = (s: string) => Decimal.parse(s);

/** 版を上げて（行をロックして）から、直してよい販売か見る。取り消し済みは拒む。請求に入っていても通し、所属を返す（呼び手が締め直す） */
export async function lockEditableSales(tx: Db, id: string, expectedVersion: number) {
  const version = await bumpVersion(tx, salesDocuments, id, expectedVersion);
  const [doc] = await tx
    .select({
      documentNumber: salesDocuments.documentNumber,
      roundingMethod: salesDocuments.roundingMethod,
      customerId: salesDocuments.customerId,
      voidedAt: salesDocuments.voidedAt,
      settlementUnitId: salesDocuments.settlementUnitId,
    })
    .from(salesDocuments)
    .where(eq(salesDocuments.id, id));
  if (doc.voidedAt !== null) throw new BusinessError("rule_violation", SALES_VOIDED_MESSAGE);
  return { ...doc, version };
}

/** 版の表に入れる今の中身。数量・単価は DB の十進数の文字列のまま */
export async function readSalesSnapshot(tx: Db, id: string): Promise<SalesSnapshot> {
  const [doc] = await tx.select().from(salesDocuments).where(eq(salesDocuments.id, id));
  const lines = await tx.select().from(salesLines).where(eq(salesLines.documentId, id)).orderBy(asc(salesLines.lineNo));
  const lineIds = lines.map((l) => l.id);
  const auxiliaries =
    lineIds.length === 0
      ? []
      : await tx.select().from(salesLineAuxiliaries).where(inArray(salesLineAuxiliaries.lineId, lineIds));
  const allocations =
    lineIds.length === 0
      ? []
      : await tx
          .select({
            salesLineId: salesLineAllocations.salesLineId,
            purchaseLineId: salesLineAllocations.purchaseLineId,
            purchaseDocumentNumber: purchaseDocuments.documentNumber,
            partnerId: purchaseLines.partnerId,
            quantity: salesLineAllocations.quantity,
          })
          .from(salesLineAllocations)
          .innerJoin(purchaseLines, eq(purchaseLines.id, salesLineAllocations.purchaseLineId))
          .innerJoin(purchaseDocuments, eq(purchaseDocuments.id, purchaseLines.documentId))
          .where(inArray(salesLineAllocations.salesLineId, lineIds))
          .orderBy(asc(salesLineAllocations.sortOrder));
  // 余分な列（id・version・監査列など）は parse が落とす
  return SalesSnapshot.parse({
    ...doc,
    voidedAt: doc.voidedAt?.toISOString() ?? null,
    lines: lines.map((l) => ({
      ...l,
      surchargeAmount:
        l.surchargeUnitPrice === null
          ? null
          : salesSurchargeAmount(dec(l.quantity), l.surchargeUnitPrice, doc.roundingMethod),
      auxiliaries: auxiliaries.filter((a) => a.lineId === l.id),
      allocations: allocations.filter((a) => a.salesLineId === l.id),
    })),
  });
}

/** 販売の保存済みの紐づけ（数量は DB の十進数の文字列） */
export const readSavedAllocations = (tx: Db, salesDocumentId: string) =>
  tx
    .select({
      salesLineId: salesLineAllocations.salesLineId,
      purchaseLineId: salesLineAllocations.purchaseLineId,
      quantity: salesLineAllocations.quantity,
    })
    .from(salesLineAllocations)
    .innerJoin(salesLines, eq(salesLines.id, salesLineAllocations.salesLineId))
    .where(eq(salesLines.documentId, salesDocumentId));

/**
 * 紐づけ先の仕入の明細を ID の昇順で for share でロックしてから読む（販売の伝票のロックのあと。
 * 仕入側の取消・確定は同じ明細を for update するので、ここで待つ。設計 2026-12-11 §4.6）
 */
export async function lockAllocationTargets(tx: Db, purchaseLineIds: readonly string[]) {
  const ids = [...new Set(purchaseLineIds)];
  if (ids.length > 0)
    await tx
      .select({ id: purchaseLines.id })
      .from(purchaseLines)
      .where(inArray(purchaseLines.id, ids))
      .orderBy(asc(purchaseLines.id))
      .for("share");
  // ロックを待つ間に入った取消・確定を見るため、ロックの後の別の文で読む
  const rows =
    ids.length === 0
      ? []
      : await tx
          .select({
            id: purchaseLines.id,
            specId: purchaseLines.specId,
            partnerId: purchaseLines.partnerId,
            fixed: sql<boolean>`${purchaseLines.fixedAt} IS NOT NULL`,
            voidedAt: purchaseDocuments.voidedAt,
            documentNumber: purchaseDocuments.documentNumber,
          })
          .from(purchaseLines)
          .innerJoin(purchaseDocuments, eq(purchaseDocuments.id, purchaseLines.documentId))
          .where(inArray(purchaseLines.id, ids));
  return new Map(rows.map((r) => [r.id, r]));
}

type FieldErrors = Record<string, string[]>;
const addIssue = (errors: FieldErrors, key: string, message: string) => {
  (errors[key] ??= []).push(message);
};

export async function saveSales(
  userId: string,
  input: SaveSalesInput,
  db: Db = getDb(),
): Promise<{ id: string; version: number; documentNumber: string; overpay: Overpay | null }> {
  return runInTransaction(db, userId, async (tx) => {
    // 受注は新規の販売にだけ。先にロックし、同時に販売にした 2 つ目はここで止まる（仕入の下書きと同じ順）。
    // まとめるときは id の順にロックする（逆の順の保存と待ちの輪を作らない）
    const orders: Awaited<ReturnType<typeof lockOpenOrder>>[] = [];
    // 待ちの輪を防ぐのに要るのは、どの保存も同じ順でロックすること（入力で小文字にそろえてあるので文字列の順で決まる）
    for (const orderId of [...input.orderIds].sort()) orders.push(await lockOpenOrder(tx, orderId));
    if (orders.length > 0 && input.id !== null) throw notFound();
    // 2 件以上は、販売の画面で得意先を変えて別の得意先の受注を済みにしないよう確かめる（1 件は今までどおり見ない）
    if (orders.length > 1 && orders.some((o) => o.partnerId !== input.customerId))
      throw new BusinessError("rule_violation", ORDER_CUSTOMER_MISMATCH_MESSAGE);
    // 既存で版が無い入力は、どの版とも合わないので競合になる
    const existing = input.id === null ? null : await lockEditableSales(tx, input.id, input.version ?? 0);

    // 保存前の明細。残す明細 id は重複を拒み、他の販売の明細 id は見つからない
    const oldLines =
      input.id === null
        ? []
        : await tx
            .select({
              id: salesLines.id,
              specId: salesLines.specId,
              taxCategoryId: salesLines.taxCategoryId,
              surchargeTypeId: salesLines.surchargeTypeId,
            })
            .from(salesLines)
            .where(eq(salesLines.documentId, input.id));
    const keptIds = input.lines.flatMap((l) => (l.id === null ? [] : [l.id]));
    if (new Set(keptIds).size !== keptIds.length || keptIds.some((k) => !oldLines.some((o) => o.id === k)))
      throw notFound();
    const storedSpecIds = new Set(oldLines.map((l) => l.specId));
    const storedTaxIds = new Set(oldLines.map((l) => l.taxCategoryId));
    const storedSurchargeIds = new Set(oldLines.flatMap((l) => (l.surchargeTypeId ? [l.surchargeTypeId] : [])));
    const storedTypeIds = new Set(
      oldLines.length === 0
        ? []
        : (
            await tx
              .select({ id: salesLineAuxiliaries.auxiliaryQuantityTypeId })
              .from(salesLineAuxiliaries)
              .where(
                inArray(
                  salesLineAuxiliaries.lineId,
                  oldLines.map((l) => l.id),
                ),
              )
          ).map((r) => r.id),
    );

    // 得意先: 得意先でなくなった・利用停止も、今の販売の得意先なら選べたまま
    const [customer] = await tx
      .select({ isCustomer: partners.isCustomer, isSuspended: partners.isSuspended })
      .from(partners)
      .where(and(eq(partners.id, input.customerId), eq(partners.isSystemCompany, false)));
    const selectable = customer && customer.isCustomer && !customer.isSuspended;
    if (!customer || (!selectable && input.customerId !== existing?.customerId)) throw notFound();

    // 区分の値は入力を信じず DB から引く
    const specRows = await tx
      .select({
        id: specs.id,
        categoryId: itemCategories.id,
        unitName: units.name,
        pricingMode: itemCategories.pricingMode,
        splitInventoryBySupplier: itemCategories.splitInventoryBySupplier,
        tracksInventory: itemCategories.tracksInventory,
        allowsSurcharge: itemCategories.allowsSurcharge,
        allowsAuxiliaryQuantity: itemCategories.allowsAuxiliaryQuantity,
        defaultTaxCategoryId: itemCategories.defaultTaxCategoryId,
        // 画面が出さない規格・区分（停止中、調整項目、規格の表裏）。getSalesForm と同じ
        hidden: sql<boolean>`${specs.isSuspended} OR ${items.isSuspended} OR ${itemCategories.isSuspended} OR ${itemCategories.allowsSettlementAdjustment} OR NOT (${specs.isBase} <> ${itemCategories.usesSpecs})`,
      })
      .from(specs)
      .innerJoin(items, eq(items.id, specs.itemId))
      .innerJoin(units, eq(units.id, items.unitId))
      .innerJoin(itemCategories, eq(itemCategories.id, items.categoryId))
      .where(inArray(specs.id, [...new Set(input.lines.map((l) => l.specId))]));
    const specInfo = new Map(specRows.map((r) => [r.id, r]));

    const taxRows = await tx
      .select({ id: taxCategories.id, isSuspended: taxCategories.isSuspended })
      .from(taxCategories)
      .where(inArray(taxCategories.id, [...new Set(input.lines.map((l) => l.taxCategoryId))]));
    const taxSuspended = new Map(taxRows.map((t) => [t.id, t.isSuspended]));

    const surchargeIds = [...new Set(input.lines.flatMap((l) => (l.surchargeTypeId ? [l.surchargeTypeId] : [])))];
    const surchargeRows =
      surchargeIds.length === 0
        ? []
        : await tx.select().from(surchargeTypes).where(inArray(surchargeTypes.id, surchargeIds));
    const surchargeInfo = new Map(surchargeRows.map((s) => [s.id, s]));

    const typeIds = [...new Set(input.lines.flatMap((l) => l.auxiliaries.map((a) => a.typeId)))];
    const auxRows =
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
    const auxType = new Map(auxRows.map((t) => [t.id, t]));

    // 仕入先（紐づけない明細）。仕入先であること
    const sourceIds = [...new Set(input.lines.flatMap((l) => (l.sourcePartnerId ? [l.sourcePartnerId] : [])))];
    const sourceRows =
      sourceIds.length === 0
        ? []
        : await tx
            .select({ id: partners.id })
            .from(partners)
            .where(
              and(inArray(partners.id, sourceIds), eq(partners.isSupplier, true), eq(partners.isSystemCompany, false)),
            );
    const knownSources = new Set(sourceRows.map((p) => p.id));

    // 紐づけ先の仕入明細（誤りは明細のフィールドに付けるので、先に全部読む）。保存済みの紐づけ先も、確定の守りと在庫不足のために読む
    const savedAllocs = input.id === null ? [] : await readSavedAllocations(tx, input.id);
    const targets = await lockAllocationTargets(tx, [
      ...input.lines.flatMap((l) => l.allocations.map((a) => a.purchaseLineId)),
      ...savedAllocs.map((a) => a.purchaseLineId),
    ]);
    const savedPair = (salesLineId: string | null, purchaseLineId: string) =>
      savedAllocs.some((s) => s.salesLineId === salesLineId && s.purchaseLineId === purchaseLineId);

    const fieldErrors: FieldErrors = {};
    const lines = input.lines.map((line, i) => {
      const category = specInfo.get(line.specId);
      if (!category || category.categoryId !== line.categoryId) throw notFound();
      if (category.hidden && !storedSpecIds.has(line.specId)) throw notFound();
      // 税率区分: 無ければ拒む。停止中は、保存済み・非課税・区分の既定だけ通す
      const taxStopped = taxSuspended.get(line.taxCategoryId);
      const taxKept =
        storedTaxIds.has(line.taxCategoryId) ||
        line.taxCategoryId === NON_TAXABLE_TAX_CATEGORY_ID ||
        line.taxCategoryId === category.defaultTaxCategoryId;
      if (taxStopped === undefined || (taxStopped && !taxKept)) throw notFound();

      // 加算: 区分が許すか保存済みの種類だけ。名前は保存の時点のものを写す。単価が空ならマスタの値
      const surcharge = line.surchargeTypeId === null ? null : surchargeInfo.get(line.surchargeTypeId);
      if (line.surchargeTypeId !== null) {
        const stored = storedSurchargeIds.has(line.surchargeTypeId);
        if (
          !surcharge ||
          surcharge.itemCategoryId !== category.categoryId ||
          (!category.allowsSurcharge && !stored) ||
          (surcharge.isSuspended && !stored)
        )
          throw notFound();
      }
      const surchargeUnitPrice = surcharge
        ? line.surchargeUnitPrice === null
          ? surcharge.surchargeUnitPrice
          : Number(line.surchargeUnitPrice.toKey())
        : null;

      // 付帯: 区分が使うか保存済みの種類だけ、1 明細に種類は 1 つ、その区分の種類だけ
      if (line.auxiliaries.some((a) => !category.allowsAuxiliaryQuantity && !storedTypeIds.has(a.typeId)))
        throw notFound();
      if (new Set(line.auxiliaries.map((a) => a.typeId)).size !== line.auxiliaries.length) throw notFound();
      const auxiliaries = line.auxiliaries.map((a) => {
        const type = auxType.get(a.typeId);
        if (!type || type.categoryId !== category.categoryId) throw notFound();
        if (type.isSuspended && !storedTypeIds.has(type.id)) throw notFound();
        return { type, quantity: a.quantity };
      });

      for (const issue of salesLineIssues(category, line))
        addIssue(fieldErrors, `lines.${i}.${issue.field}`, issue.message);

      const allocating = category.pricingMode === "weight_settlement" && line.allocate;
      if (!allocating && line.sourcePartnerId !== null && !knownSources.has(line.sourcePartnerId)) throw notFound();
      const allocations = allocating ? line.allocations : [];
      allocations.forEach((a, j) => {
        const target = targets.get(a.purchaseLineId);
        if (!target) throw notFound();
        if (target.specId !== line.specId)
          addIssue(fieldErrors, `lines.${i}.allocations.${j}.purchaseLineId`, ALLOCATION_SPEC_MISMATCH_MESSAGE);
        else if (target.voidedAt !== null)
          addIssue(fieldErrors, `lines.${i}.allocations.${j}.purchaseLineId`, ALLOCATION_VOIDED_MESSAGE);
        // 確定した明細は、同じ販売明細の保存済みの紐づけだけ残せる（kg が同じかは下で見る）
        else if (target.fixed && !savedPair(line.id, a.purchaseLineId))
          addIssue(fieldErrors, `lines.${i}.allocations.${j}.purchaseLineId`, ALLOCATION_FIXED_MESSAGE);
      });
      return {
        line,
        category,
        quantity: line.quantity as Decimal,
        unitPrice: line.unitPrice as Decimal,
        surcharge: surcharge ? { type: surcharge, unitPrice: surchargeUnitPrice as number } : null,
        auxiliaries,
        // 紐づける明細は仕入先を持たない（仕入先は紐づけから出す）
        sourcePartnerId: allocating ? null : line.sourcePartnerId,
        allocations,
      };
    });
    // 確定した明細への保存済みの紐づけは、同じ販売明細・同じ品目・同じ kg のまま残す（設計 2026-12-11 §4.3）。
    // 区分・品目を変えた・明細を消した・別の明細へ移したときも、明細の誤りより先にこの文言で拒む
    const changedFixed = changedFixedAllocation(
      savedAllocs.flatMap((a) => {
        const t = targets.get(a.purchaseLineId);
        return t?.fixed ? [{ ...a, quantity: dec(a.quantity), documentNumber: t.documentNumber }] : [];
      }),
      lines.flatMap((l) =>
        l.allocations
          .filter((a) => targets.get(a.purchaseLineId)?.specId === l.line.specId)
          .map((a) => ({ salesLineId: l.line.id, purchaseLineId: a.purchaseLineId, quantity: a.quantity })),
      ),
    );
    if (changedFixed) throw new BusinessError("rule_violation", fixedAllocationMessage(changedFixed));

    const messages = Object.values(fieldErrors).flat();
    if (messages.length > 0)
      throw new BusinessError("invalid_input", messages[0] ?? INVALID_INPUT_MESSAGE, fieldErrors);

    // 在庫不足（WinUI 版と同じ明細ごと）: 明細の引き当てを在庫のキーごとに足し、現在庫 = 在庫ビューの残り + 編集なら同じ明細の保存済みの量。
    // 引き当ては在庫ビューと同じ数え方（stockUses）。1 つでも不足なら、確認が無い限り拒む（画面の明細ごとのバッジと同じ lineStockForecasts）
    if (!input.shortageConfirmed) {
      const allocUses = (allocs: readonly { purchaseLineId: string; quantity: Decimal }[]) =>
        allocs.map((a) => {
          const t = targets.get(a.purchaseLineId);
          return { partnerId: t?.partnerId as string, quantity: a.quantity, fixed: t?.fixed ?? false };
        });
      // 保存済みの各明細の引き当て（書く前の値。在庫ビューが今引いている分）
      const saved = new Map<string, StockUse[]>();
      if (input.id !== null) {
        const old = await tx
          .select({
            id: salesLines.id,
            specId: salesLines.specId,
            quantity: salesLines.quantity,
            sourcePartnerId: salesLines.sourcePartnerId,
            tracksInventory: itemCategories.tracksInventory,
            splitInventoryBySupplier: itemCategories.splitInventoryBySupplier,
            pricingMode: itemCategories.pricingMode,
          })
          .from(salesLines)
          .innerJoin(specs, eq(specs.id, salesLines.specId))
          .innerJoin(items, eq(items.id, specs.itemId))
          .innerJoin(itemCategories, eq(itemCategories.id, items.categoryId))
          .where(eq(salesLines.documentId, input.id));
        for (const o of old)
          saved.set(
            o.id,
            stockUses(
              o,
              o.specId,
              dec(o.quantity),
              o.sourcePartnerId,
              allocUses(
                savedAllocs.filter((a) => a.salesLineId === o.id).map((a) => ({ ...a, quantity: dec(a.quantity) })),
              ),
            ),
          );
      }
      const wanted = lines.map((l) =>
        stockUses(l.category, l.line.specId, l.quantity, l.sourcePartnerId, allocUses(l.allocations)),
      );
      const specIds = [...new Set(wanted.flat().map((u) => u.specId))];
      const balances =
        specIds.length === 0
          ? []
          : await tx.select().from(inventoryBalances).where(inArray(inventoryBalances.specId, specIds));
      const balanceOf = (specId: string, partnerId: string | null) => {
        const row = balances.find((b) => b.specId === specId && b.partnerId === partnerId);
        return row ? dec(row.quantity) : Decimal.ZERO;
      };
      for (const [i, uses] of wanted.entries()) {
        const own = lines[i].line.id === null ? [] : (saved.get(lines[i].line.id as string) ?? []);
        if (lineStockForecasts(uses, own, balanceOf).some((x) => !x.forecast.ok))
          throw new BusinessError("rule_violation", SHORTAGE_CONFIRM_REQUIRED_MESSAGE);
      }
    }

    // 端数処理: 新規だけ、販売日以前で最新の売掛の規則（既存は変えない）
    const roundingMethod: RoundingMethod =
      existing?.roundingMethod ??
      resolveRoundingMethod(
        await tx
          .select({
            target: roundingRules.target,
            effectiveFrom: roundingRules.effectiveFrom,
            method: roundingRules.method,
          })
          .from(roundingRules)
          .where(eq(roundingRules.target, "receivable")),
        "receivable",
        input.salesDate,
      );

    let documentNumber = existing?.documentNumber;
    if (documentNumber === undefined || needsRenumber(documentNumber, input.salesDate)) {
      if (existing && !input.renumberConfirmed) throw new BusinessError("rule_violation", RENUMBER_REQUIRED_MESSAGE);
      const sequence = await allocateSequence(tx, "sales", periodOf(input.salesDate));
      documentNumber = formatDocumentNumber("S", input.salesDate, sequence);
    }

    const header = {
      documentNumber,
      salesDate: input.salesDate,
      customerId: input.customerId,
      memo: orNull(input.memo),
      internalMemo: orNull(input.internalMemo),
    };
    let id = input.id;
    if (id === null) {
      const [row] = await tx
        .insert(salesDocuments)
        .values({ ...header, roundingMethod })
        .returning({ id: salesDocuments.id });
      id = row.id;
    } else {
      await tx.update(salesDocuments).set(header).where(eq(salesDocuments.id, id));
    }

    // 渡されなかった明細は消す（紐づけ・付帯も一緒に消える）。並べ替えで (document_id, line_no) の一意が途中でぶつからないよう、残す行の番号をいったん負にする
    await tx
      .delete(salesLines)
      .where(and(eq(salesLines.documentId, id), keptIds.length === 0 ? undefined : notInArray(salesLines.id, keptIds)));
    await tx
      .update(salesLines)
      .set({ lineNo: sql`-${salesLines.lineNo}` })
      .where(eq(salesLines.documentId, id));

    for (const [i, l] of lines.entries()) {
      let amount: number;
      try {
        amount = salesLineAmount(l.quantity, l.unitPrice, l.surcharge?.unitPrice ?? null, roundingMethod);
      } catch (e) {
        if (e instanceof RangeError) throw new BusinessError("invalid_input", AMOUNT_TOO_LARGE_MESSAGE);
        throw e;
      }
      const values = {
        documentId: id,
        lineNo: i + 1,
        specId: l.line.specId,
        sourcePartnerId: l.sourcePartnerId,
        quantity: l.quantity.toString(),
        unitPrice: l.unitPrice.toString(),
        unitPriceTaxMode: l.line.unitPriceTaxMode,
        taxCategoryId: l.line.taxCategoryId,
        surchargeTypeId: l.surcharge?.type.id ?? null,
        surchargeName: l.surcharge?.type.name ?? null,
        surchargeUnitPrice: l.surcharge?.unitPrice ?? null,
        lineAmount: amount,
        memo: orNull(l.line.memo),
        internalMemo: orNull(l.line.internalMemo),
      };
      let lineId = l.line.id;
      if (lineId === null) {
        const [row] = await tx.insert(salesLines).values(values).returning({ id: salesLines.id });
        lineId = row.id;
      } else {
        await tx.update(salesLines).set(values).where(eq(salesLines.id, lineId));
        // 付帯・紐づけは明細ごとに入れ替える
        await tx.delete(salesLineAuxiliaries).where(eq(salesLineAuxiliaries.lineId, lineId));
        await tx.delete(salesLineAllocations).where(eq(salesLineAllocations.salesLineId, lineId));
      }
      if (l.auxiliaries.length > 0) {
        // 名前と単位は保存の時点のものを写す（Q-061）
        await tx.insert(salesLineAuxiliaries).values(
          l.auxiliaries.map((a) => ({
            lineId,
            auxiliaryQuantityTypeId: a.type.id,
            name: a.type.name,
            unitName: a.type.unitName,
            quantity: a.quantity.toString(),
          })),
        );
      }
      if (l.allocations.length > 0) {
        await tx.insert(salesLineAllocations).values(
          l.allocations.map((a, j) => ({
            salesLineId: lineId,
            purchaseLineId: a.purchaseLineId,
            quantity: a.quantity.toString(),
            sortOrder: j,
          })),
        );
      }
    }

    const version = existing?.version ?? 1;
    await appendVersion(tx, "sales", id, version, existing ? "updated" : "created", await readSalesSnapshot(tx, id));
    // 請求に入っていれば同じトランザクションで締め直す（ロックの順の最後。設計 §6.5・§6.8）
    const overpay = existing?.settlementUnitId
      ? (await closeSettlementUnit(tx, existing.settlementUnitId, "reclosed")).overpay
      : null;
    if (orders.length > 0) {
      await tx
        .update(salesOrders)
        .set({ completedSalesDocumentId: id, completedAt: sql`now()` })
        .where(
          inArray(
            salesOrders.id,
            orders.map((o) => o.id),
          ),
        );
    }
    return { id, version, documentNumber, overpay };
  });
}
