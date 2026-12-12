// 責務: 在庫のカード（品目単位・品目×規格）と絞り込みの候補の読み出し。設計 2026-12-12 §5.2
import "server-only";

import { and, asc, desc, eq, not, or, sql, type SQL } from "drizzle-orm";

import { Decimal } from "@/core/decimal";
import type { DateOnly } from "@/core/primitives";
import { BASE_SPEC_NAME } from "@/features/masters";
import { getDb, type Db } from "@/platform/db/client";
import {
  inventoryBalanceAuxiliaries,
  inventoryBalances,
  inventoryMovements,
  itemCategories,
  items,
  partners,
  specs,
  units,
} from "@/platform/db/schema";

import type { InventoryFilter } from "../rules/inventory-query";
import { breakdownLabel, cardTitle, NAME_ORDER, type AuxAmount } from "../rules/inventory-text";
import { cardBar, shareRatio, stockStatus, type StockBar, type StockStatus } from "../rules/stock-level";

export type Option = { id: string; name: string };
export type { StockBar };

export type InventoryCard = {
  /** mode=item は品目 ID、mode=spec は規格 ID */
  key: string;
  itemId: string;
  specId: string | null;
  categoryId: string;
  title: string;
  unitName: string;
  quantity: Decimal;
  aux: AuxAmount[];
  status: StockStatus;
  bar: StockBar | null;
  /** 仕入先で分ける区分 */
  split: boolean;
  /** カードのキーの、理由＝棚卸の調整の最新の日（JST）。無ければ null */
  lastStocktakeDate: DateOnly | null;
  /** 品目単位は品目、品目×規格は規格の値。版はどちらも品目の版（規格は版を持たず、品目の版で止める） */
  threshold: { low: string | null; max: string | null; version: number };
  breakdown: {
    label: string;
    partnerId: string | null;
    specId: string;
    quantity: Decimal;
    aux: AuxAmount[];
    share: number;
  }[];
};

export type InventoryFilterOptions = {
  /** 画面の絞り込みの仕入先（停止中・自社を除く。WinUI InventoryPage） */
  suppliers: Option[];
  /** 変化ログの仕入先（停止中を除き、自社も含む。WinUI InventoryChangeLogDialog） */
  logSuppliers: Option[];
  categories: Option[];
  items: (Option & { categoryId: string })[];
  specs: (Option & { itemId: string })[];
  /** 規格を使わない区分の品目（停止中も）→ 裏の規格。棚卸はこの規格で記録する。ここに無い品目は規格を使う */
  baseSpecs: Record<string, string>;
};

/** 画面に出す規格か（規格を使う区分の、裏でない規格だけ。仕入・販売と同じ規則） */
export const visibleSpec = sql<boolean>`${itemCategories.usesSpecs} and not ${specs.isBase} and ${specs.name} <> ${BASE_SPEC_NAME}`;

const dec = (v: string | null) => (v === null ? null : Decimal.parse(v));

/** カードの範囲（区分・品目・規格）の条件。specs・items・itemCategories を参照する。仕入先はカード単位で後から絞る（WinUI 版と同じ） */
function keyWhere(f: InventoryFilter): SQL {
  return and(
    eq(itemCategories.tracksInventory, true),
    ...(f.categoryId ? [eq(items.categoryId, f.categoryId)] : []),
    ...(f.itemId ? [eq(items.id, f.itemId)] : []),
    ...(f.specId ? [eq(specs.id, f.specId)] : []),
  )!;
}

/** 名前の順。null（仕入先なし）が先頭 */
export const byName = (x: string | null, y: string | null) =>
  x === y ? 0 : x === null ? -1 : y === null ? 1 : NAME_ORDER.compare(x, y);

const keyOf = (specId: string, partnerId: string | null) => `${specId}/${partnerId}`;

/** 在庫のキー（規格×仕入先）ごとの最終棚卸日。理由＝棚卸の調整の最新の日（ビューの biz_date が JST の日付）。where は specs・items・itemCategories を参照してよい */
export async function lastStocktakeDates(
  db: Db,
  where: SQL,
): Promise<(specId: string, partnerId: string | null) => DateOnly | null> {
  const rows = await db
    .select({
      specId: inventoryMovements.specId,
      partnerId: inventoryMovements.partnerId,
      date: sql<DateOnly>`max(${inventoryMovements.bizDate})::text`,
    })
    .from(inventoryMovements)
    .innerJoin(specs, eq(specs.id, inventoryMovements.specId))
    .innerJoin(items, eq(items.id, specs.itemId))
    .innerJoin(itemCategories, eq(itemCategories.id, items.categoryId))
    .where(and(eq(inventoryMovements.kind, "stocktake"), eq(inventoryMovements.reason, "stocktake"), where))
    .groupBy(inventoryMovements.specId, inventoryMovements.partnerId);
  const byKey = new Map(rows.map((r) => [keyOf(r.specId, r.partnerId), r.date]));
  return (specId, partnerId) => byKey.get(keyOf(specId, partnerId)) ?? null;
}

/** "YYYY-MM-DD" は文字列の順が日付の順 */
const maxDate = (dates: (DateOnly | null)[]): DateOnly | null =>
  dates.reduce<DateOnly | null>((m, d) => (d !== null && (m === null || d > m) ? d : m), null);

/** 付帯数量区分ごとに足す（名前・単位は最初の行） */
type TypedAux = AuxAmount & { typeId: string };
const plainAux = (list: TypedAux[]): AuxAmount[] =>
  list.map(({ name, unitName, quantity }) => ({ name, unitName, quantity }));
function sumAux(list: TypedAux[]): AuxAmount[] {
  const byType = new Map<string, TypedAux>();
  for (const a of list) {
    const cur = byType.get(a.typeId);
    byType.set(a.typeId, cur ? { ...cur, quantity: cur.quantity.add(a.quantity) } : a);
  }
  return plainAux([...byType.values()].filter((a) => !a.quantity.isZero()));
}

export async function listInventoryCards(filter: InventoryFilter, db: Db = getDb()): Promise<InventoryCard[]> {
  const [rows, auxRows, stocktakeDate] = await Promise.all([
    db
      .select({
        specId: inventoryBalances.specId,
        partnerId: inventoryBalances.partnerId,
        quantity: inventoryBalances.quantity,
        partnerName: partners.name,
        specName: specs.name,
        specVisible: visibleSpec,
        specLow: specs.stockLow,
        specMax: specs.stockMax,
        itemId: items.id,
        itemName: items.name,
        itemLow: items.stockLow,
        itemMax: items.stockMax,
        itemVersion: items.version,
        unitName: units.name,
        categoryName: itemCategories.name,
        categoryId: itemCategories.id,
        split: itemCategories.splitInventoryBySupplier,
        usesSpecs: itemCategories.usesSpecs,
      })
      .from(inventoryBalances)
      .innerJoin(specs, eq(specs.id, inventoryBalances.specId))
      .innerJoin(items, eq(items.id, specs.itemId))
      .innerJoin(units, eq(units.id, items.unitId))
      .innerJoin(itemCategories, eq(itemCategories.id, items.categoryId))
      .leftJoin(partners, eq(partners.id, inventoryBalances.partnerId))
      .where(keyWhere(filter))
      .orderBy(
        asc(itemCategories.sortOrder),
        asc(itemCategories.name),
        asc(itemCategories.id),
        asc(items.sortOrder),
        asc(items.name),
        asc(items.id),
        asc(specs.sortOrder),
        asc(specs.name),
        asc(specs.id),
        sql`${partners.name} asc nulls last`,
      ),
    db
      .select({
        specId: inventoryBalanceAuxiliaries.specId,
        partnerId: inventoryBalanceAuxiliaries.partnerId,
        typeId: inventoryBalanceAuxiliaries.auxiliaryQuantityTypeId,
        name: inventoryBalanceAuxiliaries.name,
        unitName: inventoryBalanceAuxiliaries.unitName,
        quantity: inventoryBalanceAuxiliaries.quantity,
      })
      .from(inventoryBalanceAuxiliaries)
      .innerJoin(specs, eq(specs.id, inventoryBalanceAuxiliaries.specId))
      .innerJoin(items, eq(items.id, specs.itemId))
      .innerJoin(itemCategories, eq(itemCategories.id, items.categoryId))
      .where(keyWhere(filter)),
    lastStocktakeDates(db, keyWhere(filter)),
  ]);

  // shortcut: 付帯だけがあって残の行が無いキーは出さない（残の行は動きがあれば必ずできるため）。ずれが見つかったら付帯のキーからもカードを作る
  const auxByKey = new Map<string, TypedAux[]>();
  for (const a of auxRows) {
    const k = keyOf(a.specId, a.partnerId);
    const list = auxByKey.get(k) ?? [];
    list.push({ ...a, quantity: Decimal.parse(a.quantity) });
    auxByKey.set(k, list);
  }

  const mode = filter.mode;
  const groups = new Map<string, typeof rows>();
  for (const r of rows) {
    const k = mode === "item" ? r.itemId : r.specId;
    const list = groups.get(k) ?? [];
    list.push(r);
    groups.set(k, list);
  }

  const cards = [...groups].map(([key, rs]) => {
    const head = rs[0];
    const specName = (r: typeof head) => (r.specVisible ? r.specName : null);
    const auxOf = (r: typeof head) => auxByKey.get(keyOf(r.specId, r.partnerId)) ?? [];
    const quantity = rs.reduce((s, r) => s.add(Decimal.parse(r.quantity)), Decimal.ZERO);
    const threshold =
      mode === "item"
        ? { low: dec(head.itemLow), max: dec(head.itemMax) }
        : { low: dec(head.specLow), max: dec(head.specMax) };
    // 内訳: 品目単位はいつも（分けない・規格なしの区分も 1 行）、品目×規格は仕入先で分ける区分だけ。仕入先なしが先頭、仕入先名 → 規格名の順
    const lines = (mode === "item" || head.split ? [...rs] : []).sort(
      (x, y) => byName(x.partnerName, y.partnerName) || byName(specName(x) ?? "", specName(y) ?? ""),
    );
    const breakdown = lines.map((r) => {
      const q = Decimal.parse(r.quantity);
      return {
        label: breakdownLabel(mode, { partnerName: r.partnerName, split: r.split, specName: specName(r) }),
        partnerId: r.partnerId,
        specId: r.specId,
        quantity: q,
        aux: plainAux(auxOf(r)),
        share: shareRatio(q, quantity),
      };
    });
    const card: InventoryCard = {
      key,
      itemId: head.itemId,
      specId: mode === "spec" ? head.specId : null,
      categoryId: head.categoryId,
      title: mode === "item" ? head.itemName : cardTitle(head.itemName, specName(head)),
      unitName: head.unitName,
      quantity,
      aux: sumAux(rs.flatMap(auxOf)),
      status: stockStatus(quantity, threshold),
      bar: cardBar(mode, quantity, threshold),
      split: head.split,
      lastStocktakeDate: maxDate(rs.map((r) => stocktakeDate(r.specId, r.partnerId))),
      threshold:
        mode === "item"
          ? { low: head.itemLow, max: head.itemMax, version: head.itemVersion }
          : { low: head.specLow, max: head.specMax, version: head.itemVersion },
      breakdown,
    };
    // キーワードの当たる名前: 品目・規格・区分・単位と、内訳のラベル・規格名・仕入先名（WinUI 版と同じ）
    const names = [
      head.itemName,
      mode === "spec" ? specName(head) : null,
      head.categoryName,
      head.unitName,
      ...breakdown.map((b) => b.label),
      ...lines.flatMap((r) => [specName(r), r.partnerName]),
    ];
    return { card, rs, names, sortKey: [head.itemName, mode === "spec" ? (specName(head) ?? "") : ""] };
  });

  // 絞り込みはカード単位（WinUI 版と同じ）: 仕入先はどれかの残の行がその仕入先ならカードを丸ごと残す。状態は絞らない数量の状態
  const q = filter.q.toLowerCase();
  return cards
    .filter(
      (c) =>
        (!filter.supplierId || c.rs.some((r) => r.partnerId === filter.supplierId)) &&
        (!filter.status || c.card.status === filter.status) &&
        (!q || c.names.some((v) => v !== null && v.toLowerCase().includes(q))),
    )
    .sort((a, b) => NAME_ORDER.compare(a.sortKey[0], b.sortKey[0]) || NAME_ORDER.compare(a.sortKey[1], b.sortKey[1]))
    .map((c) => c.card);
}

export async function getInventoryFilterOptions(db: Db = getDb()): Promise<InventoryFilterOptions> {
  // 候補は WinUI 版と同じく停止中かどうかだけで選ぶ（在庫 OFF の区分も出る）
  const [supplierRows, categories, itemRows, specRows, baseRows] = await Promise.all([
    db
      .select({ id: partners.id, name: partners.name, isSystemCompany: partners.isSystemCompany })
      .from(partners)
      .where(and(or(partners.isSupplier, partners.isSystemCompany), not(partners.isSuspended)))
      .orderBy(desc(partners.createdAt), asc(partners.name), asc(partners.id)),
    db
      .select({ id: itemCategories.id, name: itemCategories.name })
      .from(itemCategories)
      .where(not(itemCategories.isSuspended))
      .orderBy(asc(itemCategories.sortOrder), asc(itemCategories.name)),
    db
      .select({ id: items.id, name: items.name, categoryId: items.categoryId })
      .from(items)
      .where(not(items.isSuspended))
      .orderBy(asc(items.sortOrder), asc(items.name)),
    db
      .select({ id: specs.id, name: specs.name, itemId: specs.itemId })
      .from(specs)
      .innerJoin(items, eq(items.id, specs.itemId))
      .innerJoin(itemCategories, eq(itemCategories.id, items.categoryId))
      .where(and(visibleSpec, not(specs.isSuspended)))
      .orderBy(asc(specs.sortOrder), asc(specs.name)),
    db
      .select({ id: specs.id, itemId: specs.itemId })
      .from(specs)
      .innerJoin(items, eq(items.id, specs.itemId))
      .innerJoin(itemCategories, eq(itemCategories.id, items.categoryId))
      .where(and(eq(specs.isBase, true), not(itemCategories.usesSpecs))),
  ]);
  const option = ({ id, name }: Option) => ({ id, name });
  return {
    suppliers: supplierRows.filter((p) => !p.isSystemCompany).map(option),
    logSuppliers: supplierRows.map(option),
    categories,
    items: itemRows,
    specs: specRows,
    baseSpecs: Object.fromEntries(baseRows.map((r) => [r.itemId, r.id])),
  };
}
