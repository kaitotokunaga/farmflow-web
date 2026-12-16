// 責務: 取引先詳細のログの読み取り（仕入・販売・出庫・請求・支払・入出金・相殺・繰越を 1 つの UNION ALL で絞り込み・並べ、50 件ずつ）。
//       ページの行だけ明細・番号を読み、文は rules で作る。設計 §6.5、WinUI PartnerActivityService.ListLogs
import "server-only";

import { asc, eq, inArray, sql, type SQL } from "drizzle-orm";

import { documentTotals } from "@/core/document-amounts";
import { Decimal, formatYen } from "@/core/decimal";
import { lineCaption, salesLineCaption } from "@/core/line-caption";
import { itemSpecLabel } from "@/core/list-query";
import type { DateOnly } from "@/core/primitives";
import { BASE_SPEC_NAME } from "@/features/masters";
import { getDb, type Db } from "@/platform/db/client";
import {
  carryovers,
  cashAllocations,
  itemCategories,
  items,
  offsets,
  partners,
  purchaseLineAuxiliaries,
  purchaseLines,
  salesDocuments,
  salesLineAllocations,
  salesLineAuxiliaries,
  salesLines,
  settlementUnits,
  specs,
  units,
} from "@/platform/db/schema";

import {
  cashLogTitle,
  documentTotalsText,
  LOG_KIND_LABEL,
  logDeliveryDate,
  logDetailTitle,
  logHref,
  logTitle,
  PARTNER_DETAIL_COPY,
  purchaseLogAmountText,
  SAME_DAY_RANK,
  type PartnerLogFilter,
  type PartnerLogKind,
} from "../rules/partner-activity";

export const LOG_PAGE_SIZE = 50;

export type PartnerLogRow = {
  kind: PartnerLogKind;
  date: DateOnly;
  id: string;
  number: string;
  title: string;
  deliveryDate: string;
  detail: { title: string; caption: string }[];
  amountText: string;
  memo: string;
  cancelled: boolean;
  href: string | null;
  cashEntryId: string | null;
  canEditCash: boolean;
};

type Base = {
  kind: PartnerLogKind;
  id: string;
  date: DateOnly;
  number: string | null;
  deliveryDate: DateOnly | null;
  memo: string | null;
  amount: number | null;
  cancelled: boolean;
};

const has = (kinds: readonly PartnerLogKind[], ...k: PartnerLogKind[]) => k.some((x) => kinds.includes(x));
const RANK = sql.raw(
  `CASE l.kind ${Object.entries(SAME_DAY_RANK)
    .map(([k, r]) => `WHEN '${k}' THEN ${r}`)
    .join(" ")} END`,
);

/** UNION ALL の枝（どれも伝票・請求／支払・入出金 1 件に 1 行） */
function arms(partnerId: string, kinds: readonly PartnerLogKind[]): SQL[] {
  const out: SQL[] = [];
  if (has(kinds, "purchase"))
    out.push(sql`SELECT 'purchase'::text, d.id, d.purchase_date, d.created_at, d.document_number,
      d.delivery_date, d.memo, NULL::integer, false
      FROM purchase_documents d WHERE d.kind = 'purchase' AND d.voided_at IS NULL AND d.partner_id = ${partnerId}`);
  if (has(kinds, "sales"))
    out.push(sql`SELECT 'sales'::text, d.id, d.sales_date, d.created_at, d.document_number, NULL::date, d.memo, NULL::integer, false
      FROM sales_documents d WHERE d.voided_at IS NULL AND d.customer_id = ${partnerId}`);
  // 出庫: 明細の仕入先（紐づけた仕入の仕入先か仕入元）がこの取引先の販売
  if (has(kinds, "issue"))
    out.push(sql`SELECT 'issue'::text, d.id, d.sales_date, d.created_at, d.document_number, NULL::date, d.memo, NULL::integer, false
      FROM sales_documents d WHERE d.voided_at IS NULL AND EXISTS (
        SELECT 1 FROM sales_lines sl WHERE sl.document_id = d.id AND (sl.source_partner_id = ${partnerId} OR EXISTS (
          SELECT 1 FROM sales_line_allocations a JOIN purchase_lines pl ON pl.id = a.purchase_line_id
          WHERE a.sales_line_id = sl.id AND pl.partner_id = ${partnerId})))`);
  if (has(kinds, "receivable", "payable"))
    out.push(sql`SELECT u.side::text, u.id, u.issue_date, u.created_at, u.unit_number, NULL::date, u.memo, u.target_amount, false
      FROM settlement_units u WHERE u.voided_at IS NULL AND u.partner_id = ${partnerId}`);
  if (has(kinds, "receipt", "disbursement"))
    out.push(sql`SELECT CASE e.side WHEN 'receivable' THEN 'receipt' ELSE 'disbursement' END, e.id, e.entry_date, e.created_at,
      NULL::text, NULL::date, e.memo, e.amount, e.cancelled
      FROM cash_entries e WHERE e.partner_id = ${partnerId}`);
  // 相殺: 日付・メモ・額は最新の世代（設計 §5.7。額は WinUI だと最初の世代。§10.2 の 3 で聞く）。番号は後で請求側から読む
  if (has(kinds, "offset"))
    out.push(sql`SELECT 'offset'::text, o.id, a.offset_date, o.created_at, NULL::text, NULL::date, a.memo, a.amount, o.cancelled
      FROM offsets o JOIN offset_amounts a ON a.offset_id = o.id WHERE o.partner_id = ${partnerId}`);
  // 繰越: 日付は繰越日、メモは無い（設計 §5.7）。番号は後で先から読む
  if (has(kinds, "carryover"))
    out.push(sql`SELECT 'carryover'::text, c.id, c.carryover_date, c.created_at, NULL::text, NULL::date, NULL::text, c.amount, c.cancelled
      FROM carryovers c WHERE c.partner_id = ${partnerId}`);
  return out;
}

const specTitle = (l: { usesSpecs: boolean; isBase: boolean; itemName: string; specName: string }) =>
  itemSpecLabel(l.itemName, l.usesSpecs && !l.isBase && l.specName !== BASE_SPEC_NAME ? l.specName : null);
const auxOf = (aux: { lineId: string; name: string; unitName: string; quantity: string }[], lineId: string) =>
  aux.filter((a) => a.lineId === lineId).map((a) => ({ ...a, quantity: Decimal.parse(a.quantity) }));
const lineItem = {
  usesSpecs: itemCategories.usesSpecs,
  isBase: specs.isBase,
  itemName: items.name,
  specName: specs.name,
  unitName: units.name,
};

/** 仕入の明細（明細番号順）と付帯 */
async function readPurchaseLines(db: Db, ids: string[]) {
  if (ids.length === 0) return { lines: [], aux: [] };
  const lines = await db
    .select({
      id: purchaseLines.id,
      documentId: purchaseLines.documentId,
      categoryId: itemCategories.id,
      pricingMode: itemCategories.pricingMode,
      grossQuantity: purchaseLines.grossQuantity,
      quantity: purchaseLines.quantity,
      lineAmount: purchaseLines.lineAmount,
      unitPriceTaxMode: purchaseLines.unitPriceTaxMode,
      ...lineItem,
    })
    .from(purchaseLines)
    .innerJoin(specs, eq(specs.id, purchaseLines.specId))
    .innerJoin(items, eq(items.id, specs.itemId))
    .innerJoin(units, eq(units.id, items.unitId))
    .innerJoin(itemCategories, eq(itemCategories.id, items.categoryId))
    .where(inArray(purchaseLines.documentId, ids))
    .orderBy(asc(purchaseLines.documentId), asc(purchaseLines.lineNo));
  const aux =
    lines.length === 0
      ? []
      : await db
          .select({
            lineId: purchaseLineAuxiliaries.lineId,
            name: purchaseLineAuxiliaries.name,
            unitName: purchaseLineAuxiliaries.unitName,
            quantity: purchaseLineAuxiliaries.quantity,
          })
          .from(purchaseLineAuxiliaries)
          .where(
            inArray(
              purchaseLineAuxiliaries.lineId,
              lines.map((l) => l.id),
            ),
          )
          .orderBy(asc(purchaseLineAuxiliaries.lineId), asc(purchaseLineAuxiliaries.name));
  return { lines, aux };
}

/** 販売の明細（明細番号順）・付帯・明細の仕入先（紐づけた仕入の仕入先、無ければ仕入元）と得意先名 */
async function readSalesLines(db: Db, ids: string[]) {
  if (ids.length === 0) return { lines: [], aux: [], suppliers: [], customers: [] };
  const lines = await db
    .select({
      id: salesLines.id,
      documentId: salesLines.documentId,
      sourcePartnerId: salesLines.sourcePartnerId,
      sourceName: partners.name,
      quantity: salesLines.quantity,
      lineAmount: salesLines.lineAmount,
      unitPriceTaxMode: salesLines.unitPriceTaxMode,
      ...lineItem,
    })
    .from(salesLines)
    .innerJoin(specs, eq(specs.id, salesLines.specId))
    .innerJoin(items, eq(items.id, specs.itemId))
    .innerJoin(units, eq(units.id, items.unitId))
    .innerJoin(itemCategories, eq(itemCategories.id, items.categoryId))
    .leftJoin(partners, eq(partners.id, salesLines.sourcePartnerId))
    .where(inArray(salesLines.documentId, ids))
    .orderBy(asc(salesLines.documentId), asc(salesLines.lineNo));
  const lineIds = lines.map((l) => l.id);
  const [aux, suppliers, customers] = await Promise.all([
    lineIds.length === 0
      ? []
      : db
          .select({
            lineId: salesLineAuxiliaries.lineId,
            name: salesLineAuxiliaries.name,
            unitName: salesLineAuxiliaries.unitName,
            quantity: salesLineAuxiliaries.quantity,
          })
          .from(salesLineAuxiliaries)
          .where(inArray(salesLineAuxiliaries.lineId, lineIds))
          .orderBy(asc(salesLineAuxiliaries.lineId), asc(salesLineAuxiliaries.name)),
    lineIds.length === 0
      ? []
      : db
          .select({ lineId: salesLineAllocations.salesLineId, partnerId: partners.id, name: partners.name })
          .from(salesLineAllocations)
          .innerJoin(purchaseLines, eq(purchaseLines.id, salesLineAllocations.purchaseLineId))
          .innerJoin(partners, eq(partners.id, purchaseLines.partnerId))
          .where(inArray(salesLineAllocations.salesLineId, lineIds))
          .orderBy(asc(salesLineAllocations.salesLineId), asc(salesLineAllocations.sortOrder)),
    db
      .select({ id: salesDocuments.id, name: partners.name })
      .from(salesDocuments)
      .innerJoin(partners, eq(partners.id, salesDocuments.customerId))
      .where(inArray(salesDocuments.id, ids)),
  ]);
  return { lines, aux, suppliers, customers };
}

/** 入出金の番号の充当: 取り消していない充当の先頭、無ければ取り消した充当の先頭（充当の作成時刻 → id の古い方）。削除した請求／支払なら番号なし */
async function readCashUnits(db: Db, ids: string[]) {
  if (ids.length === 0) return [];
  return db
    .selectDistinctOn([cashAllocations.cashEntryId], {
      cashEntryId: cashAllocations.cashEntryId,
      unitId: settlementUnits.id,
      unitNumber: settlementUnits.unitNumber,
      voidedAt: settlementUnits.voidedAt,
    })
    .from(cashAllocations)
    .innerJoin(settlementUnits, eq(settlementUnits.id, cashAllocations.settlementUnitId))
    .where(inArray(cashAllocations.cashEntryId, ids))
    .orderBy(
      asc(cashAllocations.cashEntryId),
      asc(cashAllocations.cancelled),
      asc(cashAllocations.createdAt),
      asc(cashAllocations.id),
    );
}

/** 相殺の請求側。削除した請求なら番号なし */
async function readOffsetUnits(db: Db, ids: string[]) {
  if (ids.length === 0) return [];
  return db
    .select({
      offsetId: offsets.id,
      unitId: settlementUnits.id,
      unitNumber: settlementUnits.unitNumber,
      voidedAt: settlementUnits.voidedAt,
    })
    .from(offsets)
    .innerJoin(settlementUnits, eq(settlementUnits.id, offsets.receivableUnitId))
    .where(inArray(offsets.id, ids));
}

/** 繰越の先。削除した先なら番号なし（B5） */
async function readCarryoverUnits(db: Db, ids: string[]) {
  if (ids.length === 0) return [];
  return db
    .select({
      carryoverId: carryovers.id,
      side: carryovers.side,
      unitId: settlementUnits.id,
      unitNumber: settlementUnits.unitNumber,
      voidedAt: settlementUnits.voidedAt,
    })
    .from(carryovers)
    .innerJoin(settlementUnits, eq(settlementUnits.id, carryovers.toUnitId))
    .where(inArray(carryovers.id, ids));
}

/** ログの 1 ページ。期間が逆（開始 > 終了）は入れ替えず 0 件（WinUI どおり） */
export async function listPartnerLogs(
  partnerId: string,
  filter: PartnerLogFilter,
  db: Db = getDb(),
): Promise<{ rows: PartnerLogRow[]; hasNext: boolean }> {
  const parts = arms(partnerId, filter.kinds);
  if (parts.length === 0) return { rows: [], hasNext: false };
  const conds = [sql`l.kind IN ${filter.kinds}`];
  if (filter.from) conds.push(sql`l.date >= ${filter.from}`);
  if (filter.to) conds.push(sql`l.date <= ${filter.to}`);
  // 同じ販売が販売と出庫の両方になるので、最後の決め手は種別の降順（販売が上。WinUI は販売を先に足す安定な並べ替え）
  const found = await db.execute<Base>(sql`
    SELECT l.kind, l.id, l.date, l.number, l.delivery_date AS "deliveryDate", l.memo, l.amount, l.cancelled
    FROM (${sql.join(parts, sql` UNION ALL `)}) l(kind, id, date, created_at, number, delivery_date, memo, amount, cancelled)
    WHERE ${sql.join(conds, sql` AND `)}
    ORDER BY l.date DESC, ${RANK} DESC, l.created_at DESC, l.id DESC, l.kind DESC
    LIMIT ${LOG_PAGE_SIZE + 1} OFFSET ${(filter.page - 1) * LOG_PAGE_SIZE}`);
  const page = [...found].slice(0, LOG_PAGE_SIZE);

  const idsOf = (...k: PartnerLogKind[]) => [...new Set(page.filter((r) => k.includes(r.kind)).map((r) => r.id))];
  const [purchase, sales, cashUnits, offsetUnits, carryoverUnits] = await Promise.all([
    readPurchaseLines(db, idsOf("purchase")),
    readSalesLines(db, idsOf("sales", "issue")),
    readCashUnits(db, idsOf("receipt", "disbursement")),
    readOffsetUnits(db, idsOf("offset")),
    readCarryoverUnits(db, idsOf("carryover")),
  ]);

  const rows = page.map((r): PartnerLogRow => {
    const base = {
      kind: r.kind,
      date: r.date,
      id: r.id,
      number: r.number ?? "",
      title: LOG_KIND_LABEL[r.kind],
      deliveryDate: PARTNER_DETAIL_COPY.none,
      detail: [] as { title: string; caption: string }[],
      memo: r.memo ?? "",
      cancelled: r.cancelled,
      cashEntryId: null,
      canEditCash: false,
    };
    if (r.kind === "purchase") {
      const ls = purchase.lines.filter((l) => l.documentId === r.id);
      const t = documentTotals(ls);
      return {
        ...base,
        deliveryDate: logDeliveryDate(r.deliveryDate),
        detail: ls.map((l) => ({
          title: specTitle(l),
          caption: lineCaption({
            pricingMode: l.pricingMode,
            unitName: l.unitName,
            grossQuantity: l.grossQuantity === null ? null : Decimal.parse(l.grossQuantity),
            quantity: l.quantity === null ? null : Decimal.parse(l.quantity),
            auxiliaries: auxOf(purchase.aux, l.id),
          }),
        })),
        amountText: purchaseLogAmountText({ ex: t.taxExcluded, inc: t.taxIncluded, unconfirmed: t.unconfirmed }),
        href: logHref({ kind: r.kind, id: r.id, categoryId: ls[0]?.categoryId ?? null }),
      };
    }
    if (r.kind === "sales" || r.kind === "issue") {
      const all = sales.lines.filter((l) => l.documentId === r.id);
      const suppliersOf = (l: (typeof all)[number]) => {
        const linked = sales.suppliers.filter((s) => s.lineId === l.id);
        if (linked.length > 0) return linked;
        return l.sourcePartnerId && l.sourceName ? [{ partnerId: l.sourcePartnerId, name: l.sourceName }] : [];
      };
      const ls = r.kind === "issue" ? all.filter((l) => suppliersOf(l).some((s) => s.partnerId === partnerId)) : all;
      const customer = sales.customers.find((c) => c.id === r.id)!.name;
      const t = documentTotals(all);
      return {
        ...base,
        detail: ls.map((l) => ({
          title: logDetailTitle(r.kind === "issue" ? [customer] : suppliersOf(l).map((s) => s.name), specTitle(l)),
          caption: salesLineCaption({
            unitName: l.unitName,
            quantity: Decimal.parse(l.quantity),
            auxiliaries: auxOf(sales.aux, l.id),
          }),
        })),
        amountText: r.kind === "issue" ? PARTNER_DETAIL_COPY.none : documentTotalsText(t.taxExcluded, t.taxIncluded),
        href: logHref({ kind: r.kind, id: r.id }),
      };
    }
    if (r.kind === "receivable" || r.kind === "payable")
      return { ...base, amountText: formatYen(r.amount!), href: logHref({ kind: r.kind, id: r.id }) };
    if (r.kind === "offset") {
      const unit = offsetUnits.find((u) => u.offsetId === r.id);
      const live = unit && unit.voidedAt === null ? unit : null;
      return {
        ...base,
        number: live?.unitNumber ?? "",
        title: logTitle(r.kind, r.cancelled),
        amountText: formatYen(r.amount!),
        href: logHref({ kind: r.kind, id: r.id, unitId: live?.unitId ?? null }),
      };
    }
    if (r.kind === "carryover") {
      const unit = carryoverUnits.find((u) => u.carryoverId === r.id);
      const live = unit && unit.voidedAt === null ? unit : null;
      return {
        ...base,
        number: live?.unitNumber ?? "",
        title: logTitle(r.kind, r.cancelled),
        amountText: formatYen(r.amount!),
        href: logHref({ kind: r.kind, id: r.id, unitId: live?.unitId ?? null, side: live?.side ?? null }),
      };
    }
    // 入金／出金（返金・返還、取り消したものも）
    const unit = cashUnits.find((u) => u.cashEntryId === r.id);
    const live = unit && unit.voidedAt === null ? unit : null;
    return {
      ...base,
      number: live?.unitNumber ?? "",
      title: cashLogTitle(r.kind === "receipt" ? "receivable" : "payable", r.amount!, r.cancelled),
      amountText: formatYen(r.amount!),
      href: logHref({ kind: r.kind, id: r.id, unitId: live?.unitId ?? null }),
      cashEntryId: r.id,
      canEditCash: !r.cancelled,
    };
  });
  return { rows, hasNext: found.length > LOG_PAGE_SIZE };
}
