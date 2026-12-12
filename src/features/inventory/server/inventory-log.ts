// 責務: 在庫変化ログ（上の数量・棒・付帯残と、動きの一覧）の読み出し。設計 2026-12-12 §5.3
import "server-only";

import { and, asc, desc, eq, getViewSelectedFields, inArray, isNull, or, sql, type SQL } from "drizzle-orm";
import { alias, type AnyPgColumn } from "drizzle-orm/pg-core";

import { Decimal } from "@/core/decimal";
import type { DateOnly } from "@/core/primitives";
import { getDb, type Db } from "@/platform/db/client";
import {
  inventoryBalanceAuxiliaries,
  inventoryBalances,
  inventoryMovementAuxiliaries,
  inventoryMovements,
  itemCategories,
  items,
  partners,
  purchaseLines,
  salesLineAllocations,
  specs,
  units,
} from "@/platform/db/schema";

import type { InventoryLogQuery } from "../rules/inventory-query";
import {
  adjustmentSummary,
  documentSummary,
  NAME_ORDER,
  type AuxAmount,
  type MovementKind,
} from "../rules/inventory-text";
import { shareRatio, stockBar, type StockBar } from "../rules/stock-level";
import { visibleSpec, type Option } from "./inventory-cards";

export type InventoryLogRow = {
  key: string;
  bizDate: DateOnly;
  kind: MovementKind;
  supplierName: string | null;
  customerName: string | null;
  /** 規格を出さない区分・裏の規格は "" */
  specLabel: string;
  quantity: Decimal;
  excluded: "fixed" | "unallocated" | null;
  auxDelta: AuxAmount[];
  memo: string | null;
  summary: string;
  /** 伝票へのリンクの材料（rules の documentHref で組む）。棚卸は null */
  documentId: string | null;
  /** 理由が棚卸の調整だけ（修正のダイアログを開く）。破棄などの調整・伝票の行は null */
  adjustmentId: string | null;
  categoryId: string;
};

export type InventoryLog = {
  header: {
    categoryName: string;
    itemName: string;
    quantity: Decimal;
    unitName: string;
    aux: AuxAmount[];
    /** 仕入先も規格も選んでいなければ品目の閾値の棒、どちらかを選べば品目全体に対する割合の棒 */
    bar: StockBar;
    split: boolean;
  };
  customers: Option[];
  rows: InventoryLogRow[];
  hasMore: boolean;
};

const dec = (v: string | null) => (v === null ? null : Decimal.parse(v));
const customers = alias(partners, "customers");

export async function getInventoryLog(q: InventoryLogQuery, db: Db = getDb()): Promise<InventoryLog | null> {
  if (!q.itemId) return null;
  const [item] = await db
    .select({
      categoryId: itemCategories.id,
      categoryName: itemCategories.name,
      split: itemCategories.splitInventoryBySupplier,
      itemName: items.name,
      unitName: units.name,
      low: items.stockLow,
      max: items.stockMax,
    })
    .from(items)
    .innerJoin(itemCategories, eq(itemCategories.id, items.categoryId))
    .innerJoin(units, eq(units.id, items.unitId))
    .where(and(eq(items.id, q.itemId), eq(itemCategories.tracksInventory, true)));
  // 別の区分の品目を指した URL も「無い」とする
  if (!item || (q.categoryId && q.categoryId !== item.categoryId)) return null;

  /** 在庫のキー（品目・規格・仕入先）の条件。specs を参照する */
  const keyWhere = (partnerId: AnyPgColumn) =>
    and(
      eq(specs.itemId, q.itemId!),
      ...(q.specId ? [eq(specs.id, q.specId)] : []),
      ...(q.supplierId ? [eq(partnerId, q.supplierId)] : []),
    );
  const listWhere: SQL[] = [
    ...(q.customerId ? [eq(inventoryMovements.customerId, q.customerId)] : []),
    ...(q.kind === "purchase" ? [inArray(inventoryMovements.kind, ["purchase", "harvest"])] : []),
    ...(q.kind && q.kind !== "purchase" ? [eq(inventoryMovements.kind, q.kind)] : []),
  ];

  const [[total], auxTotal, customerRows, moves] = await Promise.all([
    db
      .select({
        quantity: sql<string>`coalesce(sum(${inventoryBalances.quantity}) filter (where ${keyWhere(inventoryBalances.partnerId)}), 0)`,
        itemQuantity: sql<string>`coalesce(sum(${inventoryBalances.quantity}), 0)`,
      })
      .from(inventoryBalances)
      .innerJoin(specs, eq(specs.id, inventoryBalances.specId))
      .where(eq(specs.itemId, q.itemId)),
    db
      .select({
        name: sql<string>`max(${inventoryBalanceAuxiliaries.name})`,
        unitName: sql<string>`max(${inventoryBalanceAuxiliaries.unitName})`,
        quantity: sql<string>`sum(${inventoryBalanceAuxiliaries.quantity})`,
      })
      .from(inventoryBalanceAuxiliaries)
      .innerJoin(specs, eq(specs.id, inventoryBalanceAuxiliaries.specId))
      .where(keyWhere(inventoryBalanceAuxiliaries.partnerId))
      .groupBy(inventoryBalanceAuxiliaries.auxiliaryQuantityTypeId)
      .having(sql`sum(${inventoryBalanceAuxiliaries.quantity}) <> 0`),
    db
      .selectDistinct({ id: partners.id, name: partners.name })
      .from(inventoryMovements)
      .innerJoin(specs, eq(specs.id, inventoryMovements.specId))
      .innerJoin(partners, eq(partners.id, inventoryMovements.customerId))
      .where(and(eq(specs.itemId, q.itemId), eq(inventoryMovements.kind, "sales")))
      .orderBy(asc(partners.name), asc(partners.id)),
    db
      .select({
        m: getViewSelectedFields(inventoryMovements),
        supplierName: partners.name,
        customerName: customers.name,
        specName: specs.name,
        specVisible: visibleSpec,
      })
      .from(inventoryMovements)
      .innerJoin(specs, eq(specs.id, inventoryMovements.specId))
      .innerJoin(items, eq(items.id, specs.itemId))
      .innerJoin(itemCategories, eq(itemCategories.id, items.categoryId))
      .leftJoin(partners, eq(partners.id, inventoryMovements.sourcePartnerId))
      .leftJoin(customers, eq(customers.id, inventoryMovements.customerId))
      .where(and(keyWhere(inventoryMovements.partnerId), ...listWhere))
      .orderBy(
        desc(inventoryMovements.bizDate),
        desc(inventoryMovements.createdAt),
        desc(inventoryMovements.documentNumber),
        asc(inventoryMovements.lineId),
        asc(inventoryMovements.adjustmentId),
        asc(inventoryMovements.specId),
        asc(inventoryMovements.sourcePartnerId),
        asc(inventoryMovements.quantity),
      )
      .limit(q.limit + 1),
  ]);

  const shown = moves.slice(0, q.limit);
  const lineIds = [...new Set(shown.flatMap((r) => (r.m.lineId ? [r.m.lineId] : [])))];
  const adjustmentIds = shown.flatMap((r) => (r.m.adjustmentId ? [r.m.adjustmentId] : []));
  const salesLineIds = [...new Set(shown.flatMap((r) => (r.m.kind === "sales" && r.m.lineId ? [r.m.lineId] : [])))];
  const [auxRows, firstAllocations] = await Promise.all([
    lineIds.length + adjustmentIds.length === 0
      ? []
      : db
          .select({
            kind: inventoryMovementAuxiliaries.kind,
            lineId: inventoryMovementAuxiliaries.lineId,
            adjustmentId: inventoryMovementAuxiliaries.adjustmentId,
            name: inventoryMovementAuxiliaries.name,
            unitName: inventoryMovementAuxiliaries.unitName,
            quantity: inventoryMovementAuxiliaries.quantity,
          })
          .from(inventoryMovementAuxiliaries)
          .where(
            and(
              // 数えない付帯は増減 0 なので出さない
              isNull(inventoryMovementAuxiliaries.excluded),
              or(
                ...(lineIds.length ? [inArray(inventoryMovementAuxiliaries.lineId, lineIds)] : []),
                ...(adjustmentIds.length ? [inArray(inventoryMovementAuxiliaries.adjustmentId, adjustmentIds)] : []),
              ),
            ),
          ),
    // 紐づけのある販売明細の最初の紐づけ（付帯はその行にだけ付ける）
    salesLineIds.length === 0
      ? []
      : db
          .selectDistinctOn([salesLineAllocations.salesLineId], {
            lineId: salesLineAllocations.salesLineId,
            quantity: salesLineAllocations.quantity,
            specId: purchaseLines.specId,
            partnerId: purchaseLines.partnerId,
            fixed: sql<boolean>`${purchaseLines.fixedAt} is not null`,
          })
          .from(salesLineAllocations)
          .innerJoin(purchaseLines, eq(purchaseLines.id, salesLineAllocations.purchaseLineId))
          .where(inArray(salesLineAllocations.salesLineId, salesLineIds))
          .orderBy(asc(salesLineAllocations.salesLineId), asc(salesLineAllocations.sortOrder)),
  ]);

  const firstOf = new Map(firstAllocations.map((f) => [f.lineId, f]));
  const auxAttached = new Set<string>();
  const keyCount = new Map<string, number>();
  const rows = shown.map(({ m, supplierName, customerName, specName, specVisible }): InventoryLogRow => {
    const quantity = Decimal.parse(m.quantity);
    // ビューは伝票の行に line_id、棚卸に adjustment_id を必ず入れる
    const ownerId = (m.lineId ?? m.adjustmentId)!;
    const first = m.kind === "sales" ? firstOf.get(ownerId) : undefined;
    const isFirst =
      !first ||
      (first.specId === m.specId &&
        first.partnerId === m.sourcePartnerId &&
        quantity.eq(first.fixed ? Decimal.ZERO : Decimal.parse(first.quantity).neg()));
    const owner = `${m.kind}:${ownerId}`;
    const takesAux = isFirst && !auxAttached.has(owner);
    if (takesAux) auxAttached.add(owner);
    const base = `${owner}:${m.specId}:${m.sourcePartnerId}`;
    const n = keyCount.get(base) ?? 0;
    keyCount.set(base, n + 1);
    return {
      key: n === 0 ? base : `${base}:${n}`,
      bizDate: m.bizDate,
      kind: m.kind,
      // 仕入先で分けない区分は仕入先を出さない（WinUI 版は在庫のキーの仕入先）
      supplierName: item.split ? supplierName : null,
      customerName,
      specLabel: specVisible ? specName : "",
      quantity,
      excluded: m.excluded,
      auxDelta: takesAux
        ? auxRows
            .filter((a) => a.kind === m.kind && (m.adjustmentId ? a.adjustmentId : a.lineId) === ownerId)
            .sort((a, b) => NAME_ORDER.compare(a.name, b.name))
            .map((a) => ({ name: a.name, unitName: a.unitName, quantity: Decimal.parse(a.quantity) }))
        : [],
      memo: m.memo,
      // ビューは棚卸の行に reason・前後の数量、伝票の行に伝票番号を必ず入れる
      summary:
        m.kind === "stocktake"
          ? adjustmentSummary(m.reason!, Decimal.parse(m.quantityBefore!), Decimal.parse(m.quantityAfter!))
          : documentSummary(m.documentNumber!, m.settledPending),
      documentId: m.documentId,
      adjustmentId: m.reason === "stocktake" ? m.adjustmentId : null,
      categoryId: item.categoryId,
    };
  });

  const quantity = Decimal.parse(total.quantity);
  return {
    header: {
      categoryName: item.categoryName,
      itemName: item.itemName,
      quantity,
      unitName: item.unitName,
      aux: auxTotal.map((a) => ({ name: a.name, unitName: a.unitName, quantity: Decimal.parse(a.quantity) })),
      bar:
        q.supplierId || q.specId
          ? { ratio: shareRatio(quantity, Decimal.parse(total.itemQuantity)), lowMark: null }
          : stockBar(quantity, { low: dec(item.low), max: dec(item.max) }),
      split: item.split,
    },
    customers: customerRows,
    rows,
    hasMore: moves.length > q.limit,
  };
}
