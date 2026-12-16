// 責務: 請求／支払の締め直し（締めた金額と状態の列・交付ステータス・版の行）と、その入力の読み取り（設計 §6.7）。
//       保存（save-settlement-unit）と、伝票の改訂からの締め直し（清算 1 Task 4）が同じトランザクションの中で呼ぶ
import "server-only";

import { and, asc, desc, eq, inArray, sql, type SQL } from "drizzle-orm";

import { AMOUNT_TOO_LARGE_MESSAGE } from "@/core/document-amounts";
import type { Overpay } from "@/core/overpay";
import type { Db } from "@/platform/db/client";
import {
  carryovers,
  cashAllocations,
  cashEntries,
  consumptionTaxRates,
  itemCategories,
  items,
  offsets,
  partners,
  purchaseDocuments,
  purchaseLineAuxiliaries,
  purchaseLines,
  roundingRules,
  salesDocuments,
  salesLineAuxiliaries,
  salesLines,
  settlementAdjustmentLines,
  settlementUnitVersions,
  settlementUnits,
  specs,
  taxCategories,
  units,
} from "@/platform/db/schema";
import { BusinessError, notFound } from "@/platform/errors";
import { appendVersion, type VersionChange } from "@/platform/tx/version";

import { deliveryAfterClose, printContentChanged, type PrintContent } from "../rules/delivery-status";
import { pruneLayout } from "../rules/print-layout";
import {
  closeSettlement,
  type CloseResult,
  type RoundingRuleRow,
  type Side,
  type TaxCategoryRates,
} from "../rules/settlement-close";
import { cashLockedMessage, type AdjustmentLine } from "../rules/settlement-input";
import { buildVersionContent, type SourceDocument, type SourceLine } from "../rules/version-content";
import {
  printLayout,
  settlementVersionSnapshot,
  type PrintLayout,
  type SettlementVersionSnapshot,
} from "../rules/version-snapshot";

import { settleUnitCash } from "./cash-state";
import { assertInScope, lockSettlementScope, type SettlementScope } from "./settlement-scope";

type UnitRow = typeof settlementUnits.$inferSelect;

const EMPTY_LAYOUT: PrintLayout = { mergeGroups: [], lineSpecs: [] };

/** 保存済みの印刷調整。形が壊れていれば空として扱う（締め直しを止めない） */
export const parseLayout = (json: unknown): PrintLayout => printLayout.safeParse(json).data ?? EMPTY_LAYOUT;

/** 版の header（今の行から） */
export const headerOf = (u: UnitRow): SettlementVersionSnapshot["header"] => ({
  unitNumber: u.unitNumber,
  side: u.side,
  partnerId: u.partnerId,
  name: u.name,
  issueDate: u.issueDate,
  transferDueDate: u.transferDueDate,
  sealChoice: u.sealChoice,
  deliveryStatus: u.deliveryStatus,
  memo: u.memo,
  internalMemo: u.internalMemo,
});

// 画面に出す規格だけ（規格を使う区分の表の規格。仕入の visibleSpec と同じ規則の裏返し）
const visibleSpecName = sql<string | null>`CASE WHEN ${specs.isBase} THEN NULL ELSE ${specs.name} END`;

/**
 * 対象取引（伝票と明細）を読む。並びは日付の降順 → 番号の降順、明細は line_no 順。
 * 支払は種別が仕入のものだけ（収穫は清算に入らない。WinUI SettlementTaxService）。
 * 清算重量が未確定の明細は数量・金額が null（CHECK で数量 null ⇔ 金額 null。仕入の lineAmount と同じ判定）
 */
export async function readSourceDocuments(db: Db, side: Side, where: SQL | undefined): Promise<SourceDocument[]> {
  const docs =
    side === "receivable"
      ? await db
          .select({
            id: salesDocuments.id,
            documentNumber: salesDocuments.documentNumber,
            date: salesDocuments.salesDate,
            deliveryDate: sql<string | null>`NULL`,
            memo: salesDocuments.memo,
          })
          .from(salesDocuments)
          .where(where)
          .orderBy(desc(salesDocuments.salesDate), desc(salesDocuments.documentNumber))
      : await db
          .select({
            id: purchaseDocuments.id,
            documentNumber: purchaseDocuments.documentNumber,
            date: purchaseDocuments.purchaseDate,
            deliveryDate: purchaseDocuments.deliveryDate,
            memo: purchaseDocuments.memo,
          })
          .from(purchaseDocuments)
          .where(and(eq(purchaseDocuments.kind, "purchase"), where))
          .orderBy(desc(purchaseDocuments.purchaseDate), desc(purchaseDocuments.documentNumber));
  if (docs.length === 0) return [];
  const docIds = docs.map((d) => d.id);

  const common = {
    itemName: items.name,
    specName: visibleSpecName,
    usesSpecs: itemCategories.usesSpecs,
    printSpecOnDocuments: itemCategories.printSpecOnDocuments,
    supplierName: partners.name,
    unitName: units.name,
  };
  const lineRows =
    side === "receivable"
      ? await db
          .select({
            ...common,
            documentId: salesLines.documentId,
            lineId: salesLines.id,
            lineNo: salesLines.lineNo,
            quantity: salesLines.quantity,
            grossQuantity: sql<string | null>`NULL`,
            unitPrice: salesLines.unitPrice,
            surchargeUnitPrice: salesLines.surchargeUnitPrice,
            lineAmount: salesLines.lineAmount,
            unitPriceTaxMode: salesLines.unitPriceTaxMode,
            taxCategoryId: salesLines.taxCategoryId,
            memo: salesLines.memo,
          })
          .from(salesLines)
          .innerJoin(specs, eq(specs.id, salesLines.specId))
          .innerJoin(items, eq(items.id, specs.itemId))
          .innerJoin(itemCategories, eq(itemCategories.id, items.categoryId))
          .innerJoin(units, eq(units.id, items.unitId))
          .leftJoin(partners, eq(partners.id, salesLines.sourcePartnerId))
          .where(inArray(salesLines.documentId, docIds))
          .orderBy(asc(salesLines.lineNo))
      : await db
          .select({
            ...common,
            documentId: purchaseLines.documentId,
            lineId: purchaseLines.id,
            lineNo: purchaseLines.lineNo,
            quantity: purchaseLines.quantity,
            grossQuantity: purchaseLines.grossQuantity,
            unitPrice: purchaseLines.unitPrice,
            surchargeUnitPrice: sql<number | null>`NULL`,
            lineAmount: purchaseLines.lineAmount,
            unitPriceTaxMode: purchaseLines.unitPriceTaxMode,
            taxCategoryId: purchaseLines.taxCategoryId,
            memo: purchaseLines.memo,
          })
          .from(purchaseLines)
          .innerJoin(specs, eq(specs.id, purchaseLines.specId))
          .innerJoin(items, eq(items.id, specs.itemId))
          .innerJoin(itemCategories, eq(itemCategories.id, items.categoryId))
          .innerJoin(units, eq(units.id, items.unitId))
          .leftJoin(partners, eq(partners.id, purchaseLines.partnerId))
          .where(inArray(purchaseLines.documentId, docIds))
          .orderBy(asc(purchaseLines.lineNo));

  const lineIds = lineRows.map((l) => l.lineId);
  const aux = side === "receivable" ? salesLineAuxiliaries : purchaseLineAuxiliaries;
  const auxRows =
    lineIds.length === 0
      ? []
      : await db
          .select({ lineId: aux.lineId, name: aux.name, quantity: aux.quantity, unitName: aux.unitName })
          .from(aux)
          .where(inArray(aux.lineId, lineIds))
          .orderBy(asc(aux.name));

  return docs.map((d) => ({
    ...d,
    lines: lineRows
      .filter((l) => l.documentId === d.id)
      .map(({ documentId: _, ...l }): SourceLine => ({
        ...l,
        auxiliaries: auxRows
          .filter((a) => a.lineId === l.lineId)
          .map((a) => ({ name: a.name, quantity: a.quantity, unitName: a.unitName })),
      })),
  }));
}

/** 所属の伝票の条件（請求は販売、支払は仕入） */
export const memberOf = (side: Side, unitId: string): SQL =>
  side === "receivable" ? eq(salesDocuments.settlementUnitId, unitId) : eq(purchaseDocuments.settlementUnitId, unitId);

/** 税率区分と歴代の税率（全部） */
export async function readTaxCategories(db: Db): Promise<TaxCategoryRates[]> {
  const categories = await db
    .select({ id: taxCategories.id, name: taxCategories.name, isZeroRate: taxCategories.isZeroRate })
    .from(taxCategories);
  const rates = await db
    .select({
      taxCategoryId: consumptionTaxRates.taxCategoryId,
      effectiveFrom: consumptionTaxRates.effectiveFrom,
      ratePercent: consumptionTaxRates.ratePercent,
    })
    .from(consumptionTaxRates);
  return categories.map((c) => ({
    ...c,
    rates: rates
      .filter((r) => r.taxCategoryId === c.id)
      .map((r) => ({ effectiveFrom: r.effectiveFrom, ratePercent: r.ratePercent })),
  }));
}

export const readRoundingRules = (db: Db, side: Side): Promise<RoundingRuleRow[]> =>
  db
    .select({ target: roundingRules.target, effectiveFrom: roundingRules.effectiveFrom, method: roundingRules.method })
    .from(roundingRules)
    .where(eq(roundingRules.target, side));

/** 保存済みの調整行（line_no 順） */
export async function readAdjustments(db: Db, unitId: string): Promise<(AdjustmentLine & { id: string })[]> {
  return db
    .select({
      id: settlementAdjustmentLines.id,
      specId: settlementAdjustmentLines.specId,
      name: settlementAdjustmentLines.name,
      quantity: settlementAdjustmentLines.quantity,
      unitName: settlementAdjustmentLines.unitName,
      unitPrice: settlementAdjustmentLines.unitPrice,
      unitPriceTaxMode: settlementAdjustmentLines.unitPriceTaxMode,
      sign: settlementAdjustmentLines.sign,
      amount: settlementAdjustmentLines.amount,
      taxCategoryId: settlementAdjustmentLines.taxCategoryId,
      memo: settlementAdjustmentLines.memo,
    })
    .from(settlementAdjustmentLines)
    .where(eq(settlementAdjustmentLines.unitId, unitId))
    .orderBy(asc(settlementAdjustmentLines.lineNo));
}

export async function readCloseSources(tx: Db, unitId: string) {
  const [unit] = await tx.select().from(settlementUnits).where(eq(settlementUnits.id, unitId));
  if (!unit) throw notFound();
  return {
    unit,
    documents: await readSourceDocuments(tx, unit.side, memberOf(unit.side, unitId)),
    adjustments: await readAdjustments(tx, unitId),
    taxCategories: await readTaxCategories(tx),
    roundingRules: await readRoundingRules(tx, unit.side),
  };
}

type CashActivity = { allocations: boolean; liveCashEntries: boolean; offsets: boolean; carryovers: boolean };

/**
 * 有効な充当・相殺・繰越の有無。相殺は請求側・支払側のどちらでも、繰越は元・先のどちらでも。
 * liveCashEntries は充当（取消を問わない）から辿った取り消していない入金があるか（WinUI FindCashEntries。超過で外された入金も数える）
 */
export async function readCashActivity(db: Db, unitId: string): Promise<CashActivity> {
  const [row] = await db.execute<CashActivity>(sql`
    SELECT
      EXISTS (SELECT 1 FROM ${cashAllocations}
              WHERE ${cashAllocations.settlementUnitId} = ${unitId} AND NOT ${cashAllocations.cancelled}) AS allocations,
      EXISTS (SELECT 1 FROM ${cashAllocations} JOIN ${cashEntries} ON ${cashEntries.id} = ${cashAllocations.cashEntryId}
              WHERE ${cashAllocations.settlementUnitId} = ${unitId} AND NOT ${cashEntries.cancelled}) AS "liveCashEntries",
      EXISTS (SELECT 1 FROM ${offsets}
              WHERE (${offsets.receivableUnitId} = ${unitId} OR ${offsets.payableUnitId} = ${unitId})
                AND NOT ${offsets.cancelled}) AS offsets,
      EXISTS (SELECT 1 FROM ${carryovers}
              WHERE (${carryovers.fromUnitId} = ${unitId} OR ${carryovers.toUnitId} = ${unitId})
                AND NOT ${carryovers.cancelled}) AS carryovers`);
  return row;
}

/** 相殺・繰越のある請求／支払はまだ直せない（清算 4 で外す。設計 §4.4） */
export async function guardCashActivity(db: Db, unitId: string, side: Side): Promise<void> {
  const a = await readCashActivity(db, unitId);
  if (a.offsets || a.carryovers) throw new BusinessError("rule_violation", cashLockedMessage(side));
}

/** 印字に出る今の中身を、今の所属・調整行・端数処理・税率で締め直して出す（列の値は使わない）。WinUI は詳細を開くときに計算し直すので、保存の「前」はこの値（Detail.xaml.cs:389-390）。無ければ null */
export async function readPrintContent(tx: Db, unitId: string): Promise<PrintContent | null> {
  const [found] = await tx
    .select({ id: settlementUnits.id })
    .from(settlementUnits)
    .where(eq(settlementUnits.id, unitId));
  if (!found) return null;
  const src = await readCloseSources(tx, unitId);
  return printContentOf(src, closeOf(src));
}

type CloseSources = Awaited<ReturnType<typeof readCloseSources>>;

/** 円の整数（int32）を越える金額は入力の誤りにする（仕入の yenLineAmount と同じ） */
export function withinYen<T>(f: () => T): T {
  try {
    return f();
  } catch (e) {
    if (e instanceof RangeError) throw new BusinessError("invalid_input", AMOUNT_TOO_LARGE_MESSAGE);
    throw e;
  }
}

/** 今の端数処理・税率で締める。使うのは金額だけ（状態は settleUnitCash が今の充当で出す）。相殺・繰越は guardCashActivity で無い */
const closeOf = (src: CloseSources) =>
  withinYen(() =>
    closeSettlement({
      side: src.unit.side,
      issueDate: src.unit.issueDate,
      roundingRules: src.roundingRules,
      taxCategories: src.taxCategories,
      documents: src.documents.map((d) => ({ date: d.date, lines: d.lines })),
      adjustments: src.adjustments,
      allocations: [],
      offsets: [],
      carryovers: [],
      hasBeenFullySettled: src.unit.hasBeenFullySettled,
    }),
  );

/** 締めた金額の列（未確定の旗は列を持たない。版の amounts にだけ入る） */
const amountColumns = (a: CloseResult["amounts"]) => ({
  documentsTotal: a.documentsTotal,
  adjustmentsTotal: a.adjustmentsTotal,
  taxTotal: a.taxTotal,
  clearingAmount: a.clearingAmount,
  offsetAmount: a.offsetAmount,
  carryoverAmount: a.carryoverAmount,
  targetAmount: a.targetAmount,
});

const printContentOf = (src: CloseSources, close: CloseResult): PrintContent => {
  const amounts = amountColumns(close.amounts);
  return {
    name: src.unit.name,
    issueDate: src.unit.issueDate,
    transferDueDate: src.unit.transferDueDate,
    memo: src.unit.memo,
    sealChoice: src.unit.sealChoice,
    partnerId: src.unit.partnerId,
    documentIds: src.documents.map((d) => d.id),
    amounts,
    adjustments: src.adjustments,
    printLayout: parseLayout(src.unit.printLayout),
  };
};

/** 最新の版の snapshot を写し、header だけ今の行で差し替える（削除。WinUI の取消も締め直さず最新の金額を写す） */
export async function copyLatestSnapshot(tx: Db, unit: UnitRow): Promise<SettlementVersionSnapshot> {
  const [latest] = await tx
    .select({ snapshot: settlementUnitVersions.snapshot })
    .from(settlementUnitVersions)
    .where(eq(settlementUnitVersions.unitId, unit.id))
    .orderBy(desc(settlementUnitVersions.version))
    .limit(1);
  if (!latest) throw notFound();
  return settlementVersionSnapshot.parse({ ...(latest.snapshot as object), header: headerOf(unit) });
}

/**
 * 締め直す。opts が無ければ（伝票から呼ぶとき）lockSettlementScope([自分]) でロックしてから今の version + 1 にする。
 * opts.scope は呼び手がロックしたトークン。null は同じトランザクションで作ったばかりの行（他から見えない。保存の新規・自動作成）。
 * 締めた金額の列を書き、今の充当で状態の列を書き（超過は外す）、交付ステータスを決め、凍結の中身つきの版を 1 つ足す
 */
export async function closeSettlementUnit(
  tx: Db,
  unitId: string,
  change: Extract<VersionChange, "created" | "updated" | "reclosed">,
  opts?: { version: number; scope: SettlementScope | null; printBefore?: PrintContent | null },
): Promise<{ version: number; overpay: Overpay | null }> {
  let version = opts?.version;
  if (opts?.scope) assertInScope(opts.scope, unitId);
  if (version === undefined) {
    await lockSettlementScope(tx, [unitId]);
    const [row] = await tx
      .update(settlementUnits)
      .set({ version: sql`${settlementUnits.version} + 1` })
      .where(eq(settlementUnits.id, unitId))
      .returning({ version: settlementUnits.version });
    if (!row) throw notFound();
    version = row.version;
  }

  const src = await readCloseSources(tx, unitId);
  const { unit, documents, adjustments } = src;
  await guardCashActivity(tx, unitId, unit.side);

  const amounts = closeOf(src);
  // 列の印刷調整も外れた伝票の分を落とす（WinUI は版を書くたびに prune したものを保存する。EfAppDataStore.cs:1852）
  const layout = pruneLayout(
    parseLayout(unit.printLayout),
    documents.map((d) => d.id),
  );
  await tx
    .update(settlementUnits)
    .set({ ...amountColumns(amounts.amounts), printLayout: layout })
    .where(eq(settlementUnits.id, unitId));
  const { state, overpay } = await settleUnitCash(tx, unit, amounts.amounts);
  const close = { ...amounts, state };

  const deliveryStatus = deliveryAfterClose(unit.deliveryStatus, {
    reclosedByDocument: change === "reclosed",
    printChanged: change === "updated" && printContentChanged(opts?.printBefore ?? null, printContentOf(src, close)),
    resetsDelivery: state.resetsDelivery,
  });
  if (deliveryStatus !== unit.deliveryStatus) {
    await tx.update(settlementUnits).set({ deliveryStatus }).where(eq(settlementUnits.id, unitId));
  }

  const snapshot = buildVersionContent({
    header: headerOf({ ...unit, deliveryStatus }),
    close,
    documents,
    adjustments,
    taxCategories: src.taxCategories,
    offsets: [],
    printLayout: layout,
  });
  await appendVersion(tx, "settlementUnit", unitId, version, change, snapshot);
  return { version, overpay };
}
