// 責務: 在庫のカード（品目単位・品目×規格）と絞り込みの候補の読み出し。設計 2026-12-12 §5.2
import "server-only";

import { and, asc, eq, sql, type SQL } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";

import { Decimal } from "@/core/decimal";
import { itemSpecLabel } from "@/core/list-query";
import { BASE_SPEC_NAME } from "@/features/masters";
import { getDb, type Db } from "@/platform/db/client";
import {
  inventoryBalanceAuxiliaries,
  inventoryBalances,
  itemCategories,
  items,
  partners,
  specs,
  units,
} from "@/platform/db/schema";

import type { InventoryFilter } from "../rules/inventory-query";
import { breakdownLabel, type AuxAmount } from "../rules/inventory-text";
import { shareRatio, stockBar, stockStatus, type StockStatus } from "../rules/stock-level";

export type Option = { id: string; name: string };
export type StockBar = { ratio: number; lowMark: number | null };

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
  suppliers: Option[];
  categories: Option[];
  items: (Option & { categoryId: string })[];
  specs: (Option & { itemId: string })[];
};

/** 画面に出す規格か（規格を使う区分の、裏でない規格だけ。仕入・販売と同じ規則） */
export const visibleSpec = sql<boolean>`${itemCategories.usesSpecs} and not ${specs.isBase} and ${specs.name} <> ${BASE_SPEC_NAME}`;

const dec = (v: string | null) => (v === null ? null : Decimal.parse(v));

/** 在庫のキー（仕入先・区分・品目・規格）の条件。specs・items・itemCategories を参照する */
function keyWhere(f: InventoryFilter, partnerId: AnyPgColumn): SQL {
  return and(
    eq(itemCategories.tracksInventory, true),
    ...(f.supplierId ? [eq(partnerId, f.supplierId)] : []),
    ...(f.categoryId ? [eq(items.categoryId, f.categoryId)] : []),
    ...(f.itemId ? [eq(items.id, f.itemId)] : []),
    ...(f.specId ? [eq(specs.id, f.specId)] : []),
  )!;
}

const keyOf = (specId: string, partnerId: string | null) => `${specId}/${partnerId}`;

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
  const [rows, auxRows] = await Promise.all([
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
      .where(keyWhere(filter, inventoryBalances.partnerId))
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
      .where(keyWhere(filter, inventoryBalanceAuxiliaries.partnerId)),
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

  // キーワードはカード単位（WinUI 版と同じ）: 品目・区分・単位の名前か、どれかの残の行の規格名・仕入先名に当たればカードを丸ごと残す
  const q = filter.q.toLowerCase();
  const hit = (v: string | null) => v !== null && v.toLowerCase().includes(q);
  const matched = [...groups].filter(
    ([, rs]) =>
      !q ||
      [rs[0].itemName, rs[0].categoryName, rs[0].unitName].some(hit) ||
      rs.some((r) => hit(r.partnerName) || (r.specVisible && hit(r.specName))),
  );

  const cards = matched.map(([key, rs]): InventoryCard => {
    const head = rs[0];
    const specName = (r: typeof head) => (r.specVisible ? r.specName : null);
    const auxOf = (r: typeof head) => auxByKey.get(keyOf(r.specId, r.partnerId)) ?? [];
    const quantity = rs.reduce((s, r) => s.add(Decimal.parse(r.quantity)), Decimal.ZERO);
    const threshold =
      mode === "item"
        ? { low: dec(head.itemLow), max: dec(head.itemMax) }
        : { low: dec(head.specLow), max: dec(head.specMax) };
    // 分けるものが無い（品目×規格で分けない区分、品目単位で分けない・規格を使わない区分）なら内訳なし
    const hasBreakdown = head.split || (mode === "item" && head.usesSpecs);
    return {
      key,
      itemId: head.itemId,
      specId: mode === "spec" ? head.specId : null,
      categoryId: head.categoryId,
      title: mode === "item" ? head.itemName : itemSpecLabel(head.itemName, specName(head)),
      unitName: head.unitName,
      quantity,
      aux: sumAux(rs.flatMap(auxOf)),
      status: stockStatus(quantity, threshold),
      bar: stockBar(quantity, threshold),
      split: head.split,
      breakdown: hasBreakdown
        ? rs.map((r) => {
            const q = Decimal.parse(r.quantity);
            return {
              label: breakdownLabel(mode, { partnerName: r.partnerName, split: r.split, specName: specName(r) }),
              partnerId: r.partnerId,
              specId: r.specId,
              quantity: q,
              aux: plainAux(auxOf(r)),
              share: shareRatio(q, quantity),
            };
          })
        : [],
    };
  });
  return filter.status ? cards.filter((c) => c.status === filter.status) : cards;
}

export async function getInventoryFilterOptions(db: Db = getDb()): Promise<InventoryFilterOptions> {
  const [suppliers, categories, itemRows, specRows] = await Promise.all([
    db
      .select({ id: partners.id, name: partners.name })
      .from(partners)
      .where(eq(partners.isSupplier, true))
      .orderBy(asc(partners.name), asc(partners.id)),
    db
      .select({ id: itemCategories.id, name: itemCategories.name })
      .from(itemCategories)
      .where(eq(itemCategories.tracksInventory, true))
      .orderBy(asc(itemCategories.sortOrder), asc(itemCategories.name)),
    db
      .select({ id: items.id, name: items.name, categoryId: items.categoryId })
      .from(items)
      .innerJoin(itemCategories, eq(itemCategories.id, items.categoryId))
      .where(eq(itemCategories.tracksInventory, true))
      .orderBy(asc(items.sortOrder), asc(items.name)),
    db
      .select({ id: specs.id, name: specs.name, itemId: specs.itemId })
      .from(specs)
      .innerJoin(items, eq(items.id, specs.itemId))
      .innerJoin(itemCategories, eq(itemCategories.id, items.categoryId))
      .where(and(eq(itemCategories.tracksInventory, true), visibleSpec))
      .orderBy(asc(specs.sortOrder), asc(specs.name)),
  ]);
  return { suppliers, categories, items: itemRows, specs: specRows };
}
