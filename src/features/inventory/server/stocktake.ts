// 責務: 棚卸の記録（棚卸前の照合つき）・修正・削除と、棚卸前・修正のダイアログ・まとめて棚卸の行の読み出し。設計 2026-12-12-inventory-stocktake §5.1・§5.2・§5.4
import "server-only";

import { and, asc, eq, inArray, isNull, not, or, sql, type SQL } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import type { z } from "zod";

import { Decimal } from "@/core/decimal";
import type { DateOnly } from "@/core/primitives";
import { BASE_SPEC_NAME } from "@/features/masters";
import { getDb, type Db } from "@/platform/db/client";
import {
  auxiliaryQuantityTypes,
  inventoryAdjustmentAuxiliaries,
  inventoryAdjustments,
  inventoryBalanceAuxiliaries,
  inventoryBalances,
  itemCategories,
  items,
  partners,
  specs,
  units,
} from "@/platform/db/schema";
import { BusinessError, conflict, notFound } from "@/platform/errors";
import { runInTransaction } from "@/platform/tx/run-in-transaction";
import { bumpVersion } from "@/platform/tx/version";

import { breakdownLabel, NAME_ORDER } from "../rules/inventory-text";
import {
  STOCKTAKE_EDIT_MEMO,
  stocktakeKey,
  type AuxBefore,
  type DeleteStocktakeInput,
  type RecordStocktakesInput,
  type StocktakeKey,
  type UpdateStocktakeInput,
} from "../rules/stocktake";
import { byName, lastStocktakeDates, visibleSpec } from "./inventory-cards";

export type StocktakeDetail = {
  id: string;
  version: number;
  itemId: string;
  itemName: string;
  unitName: string;
  specId: string;
  partnerId: string | null;
  /** 修正のダイアログの「仕入先: …」。仕入先なしは null */
  partnerName: string | null;
  /** 修正のダイアログの「規格: …」。裏の規格は null（WinUI SpecRules.HidesDisplayName） */
  specName: string | null;
  before: Decimal;
  after: Decimal;
  memo: string | null;
  /** 記録した子行（停止中の種類も）と、記録に無い今の種類（before = 今の残、after = before、recorded false） */
  aux: { typeId: string; name: string; unitName: string; before: Decimal; after: Decimal; recorded: boolean }[];
};

export type BulkStocktakeRow = {
  /** stocktakeKey */
  key: string;
  itemId: string;
  itemName: string;
  unitName: string;
  label: string;
  specId: string;
  partnerId: string | null;
  quantity: Decimal;
  aux: AuxBefore[];
  lastStocktakeDate: DateOnly | null;
};

/** 画面へ渡す形。十進数はクラスのまま渡せないので文字列にする */
export type BulkStocktakeRowView = Omit<BulkStocktakeRow, "quantity" | "aux"> & {
  quantity: string;
  aux: { typeId: string; name: string; unitName: string; quantity: string }[];
};
export const bulkStocktakeRowView = (r: BulkStocktakeRow): BulkStocktakeRowView => ({
  ...r,
  quantity: r.quantity.toKey(),
  aux: r.aux.map((a) => ({ ...a, quantity: a.quantity.toKey() })),
});

/** 1 件ずつのダイアログの棚卸前（画面へ渡す形。末尾の 0 を落とす。欄の初期値になる） */
export type StocktakeBeforeView = {
  quantity: string;
  aux: { typeId: string; name: string; unitName: string; quantity: string }[];
};
export const stocktakeBeforeView = (b: { quantity: Decimal; aux: AuxBefore[] }): StocktakeBeforeView => ({
  quantity: b.quantity.toKey(),
  aux: b.aux.map((a) => ({ ...a, quantity: a.quantity.toKey() })),
});

/** 修正のダイアログ（画面へ渡す形） */
export type StocktakeDetailView = {
  id: string;
  version: number;
  itemName: string;
  unitName: string;
  partnerName: string | null;
  specName: string | null;
  before: string;
  after: string;
  aux: { typeId: string; name: string; unitName: string; before: string; after: string }[];
};
export const stocktakeDetailView = (d: StocktakeDetail): StocktakeDetailView => ({
  id: d.id,
  version: d.version,
  itemName: d.itemName,
  unitName: d.unitName,
  partnerName: d.partnerName,
  specName: d.specName,
  before: d.before.toKey(),
  after: d.after.toKey(),
  aux: d.aux.map((a) => ({
    typeId: a.typeId,
    name: a.name,
    unitName: a.unitName,
    before: a.before.toKey(),
    after: a.after.toKey(),
  })),
});

/** 画面のガードを通らない入力（細工した入力・開いた後のマスタの変更） */
const ruleViolation = (message: string) => new BusinessError("rule_violation", message);

const samePartner = (col: AnyPgColumn, partnerId: string | null) =>
  partnerId === null ? isNull(col) : eq(col, partnerId);

/** 規格の品目と区分のフラグ（規格の id の順） */
const specInfos = (db: Db, specIds: string[]) =>
  db
    .select({
      specId: specs.id,
      itemId: specs.itemId,
      categoryId: itemCategories.id,
      tracksInventory: itemCategories.tracksInventory,
      split: itemCategories.splitInventoryBySupplier,
      allowsAux: itemCategories.allowsAuxiliaryQuantity,
    })
    .from(specs)
    .innerJoin(items, eq(items.id, specs.itemId))
    .innerJoin(itemCategories, eq(itemCategories.id, items.categoryId))
    .where(inArray(specs.id, specIds))
    .orderBy(asc(specs.id));

type AuxType = { typeId: string; categoryId: string; name: string; unitName: string; sortOrder: number };

/** 区分の停止中でない付帯の種類（並び順 → 名前） */
async function activeAuxTypes(db: Db, categoryIds: string[]): Promise<AuxType[]> {
  if (categoryIds.length === 0) return [];
  return db
    .select({
      typeId: auxiliaryQuantityTypes.id,
      categoryId: auxiliaryQuantityTypes.itemCategoryId,
      name: auxiliaryQuantityTypes.name,
      unitName: units.name,
      sortOrder: auxiliaryQuantityTypes.sortOrder,
    })
    .from(auxiliaryQuantityTypes)
    .innerJoin(units, eq(units.id, auxiliaryQuantityTypes.unitId))
    .where(and(inArray(auxiliaryQuantityTypes.itemCategoryId, categoryIds), not(auxiliaryQuantityTypes.isSuspended)))
    .orderBy(asc(auxiliaryQuantityTypes.sortOrder), asc(auxiliaryQuantityTypes.name), asc(auxiliaryQuantityTypes.id));
}

/** 在庫のキーの今の残（本体と付帯）。行が無ければ 0 */
async function balanceOf(db: Db, specId: string, partnerId: string | null) {
  const [[body], aux] = await Promise.all([
    db
      .select({ quantity: inventoryBalances.quantity })
      .from(inventoryBalances)
      .where(and(eq(inventoryBalances.specId, specId), samePartner(inventoryBalances.partnerId, partnerId))),
    db
      .select({
        typeId: inventoryBalanceAuxiliaries.auxiliaryQuantityTypeId,
        quantity: inventoryBalanceAuxiliaries.quantity,
      })
      .from(inventoryBalanceAuxiliaries)
      .where(
        and(
          eq(inventoryBalanceAuxiliaries.specId, specId),
          samePartner(inventoryBalanceAuxiliaries.partnerId, partnerId),
        ),
      ),
  ]);
  const auxMap = new Map(aux.map((a) => [a.typeId, Decimal.parse(a.quantity)]));
  return {
    quantity: body ? Decimal.parse(body.quantity) : Decimal.ZERO,
    aux: (typeId: string) => auxMap.get(typeId) ?? Decimal.ZERO,
  };
}

/** 1 件ずつのダイアログの棚卸前。付帯は区分の付帯の種類を全部（残が無ければ 0） */
export async function getStocktakeBefore(
  key: { itemId: string } & StocktakeKey,
  db: Db = getDb(),
): Promise<{ quantity: Decimal; aux: AuxBefore[] }> {
  const [info] = await specInfos(db, [key.specId]);
  if (info?.itemId !== key.itemId) throw notFound();
  const [types, balance] = await Promise.all([
    info.allowsAux ? activeAuxTypes(db, [info.categoryId]) : [],
    balanceOf(db, key.specId, info.split ? key.partnerId : null),
  ]);
  return {
    quantity: balance.quantity,
    aux: types.map((t) => ({ typeId: t.typeId, name: t.name, unitName: t.unitName, quantity: balance.aux(t.typeId) })),
  };
}

/**
 * 1 件ずつ・まとめての記録（1 トランザクション）。各行の今の残と画面が見た棚卸前を比べ、1 行でも違えば何も書かず stale にキーを並べる。
 * 同じ規格への棚卸は規格の行のロックで並ぶ（仕入・販売の書き込みは並ばない）。ロックは規格の id の順にまとめて取る（デッドロックを避ける）
 */
export async function recordStocktakes(
  userId: string,
  input: z.output<typeof RecordStocktakesInput>,
  db: Db = getDb(),
): Promise<{ recorded: number; stale: string[] }> {
  return runInTransaction(db, userId, async (tx) => {
    const keys = input.rows.map((r) => stocktakeKey(r));
    if (new Set(keys).size !== keys.length) throw ruleViolation("同じ在庫の行が 2 つあります。開き直してください");

    const specIds = [...new Set(input.rows.map((r) => r.specId))];
    const infos = new Map((await specInfos(tx, specIds).for("update", { of: specs })).map((s) => [s.specId, s]));
    const partnerIds = [...new Set(input.rows.flatMap((r) => (r.partnerId ? [r.partnerId] : [])))];
    const [types, stockPartners, bodies, auxBalances] = await Promise.all([
      activeAuxTypes(tx, [...new Set([...infos.values()].filter((s) => s.allowsAux).map((s) => s.categoryId))]),
      partnerIds.length === 0
        ? []
        : tx
            .select({ id: partners.id })
            .from(partners)
            .where(and(inArray(partners.id, partnerIds), or(partners.isSupplier, partners.isSystemCompany))),
      tx
        .select({
          specId: inventoryBalances.specId,
          partnerId: inventoryBalances.partnerId,
          quantity: inventoryBalances.quantity,
        })
        .from(inventoryBalances)
        .where(inArray(inventoryBalances.specId, specIds)),
      tx
        .select({
          specId: inventoryBalanceAuxiliaries.specId,
          partnerId: inventoryBalanceAuxiliaries.partnerId,
          typeId: inventoryBalanceAuxiliaries.auxiliaryQuantityTypeId,
          quantity: inventoryBalanceAuxiliaries.quantity,
        })
        .from(inventoryBalanceAuxiliaries)
        .where(inArray(inventoryBalanceAuxiliaries.specId, specIds)),
    ]);
    const typeOf = new Map(types.map((t) => [t.typeId, t]));
    const suppliers = new Set(stockPartners.map((p) => p.id));
    const bodyOf = new Map(bodies.map((b) => [stocktakeKey(b), Decimal.parse(b.quantity)]));
    const auxOf = new Map(auxBalances.map((a) => [`${stocktakeKey(a)}:${a.typeId}`, Decimal.parse(a.quantity)]));

    const stale: string[] = [];
    for (const [i, row] of input.rows.entries()) {
      const info = infos.get(row.specId);
      if (info?.itemId !== row.itemId) throw notFound();
      if (!info.tracksInventory) throw ruleViolation("在庫を数えない区分の品目です。");
      if (!info.split && row.partnerId !== null) throw ruleViolation("仕入先で在庫を分けない区分です。");
      if (row.partnerId !== null && !suppliers.has(row.partnerId)) throw ruleViolation("仕入先ではない取引先です。");
      if (row.aux.some((a) => typeOf.get(a.typeId)?.categoryId !== info.categoryId))
        throw ruleViolation("付帯数量の種類がこの区分のものではありません。");
      const k = keys[i];
      const now = (typeId: string) => auxOf.get(`${k}:${typeId}`) ?? Decimal.ZERO;
      if (!(bodyOf.get(k) ?? Decimal.ZERO).eq(row.before) || row.aux.some((a) => !now(a.typeId).eq(a.before))) {
        stale.push(k);
      }
    }
    if (stale.length > 0) return { recorded: 0, stale };

    const adjustments = await tx
      .insert(inventoryAdjustments)
      .values(
        input.rows.map((row) => ({
          specId: row.specId,
          partnerId: row.partnerId,
          reason: "stocktake" as const,
          quantityBefore: row.before.toString(),
          quantityAfter: row.after.toString(),
          quantityDelta: row.after.sub(row.before).toString(),
          memo: row.memo,
          occurredAt: sql`now()`,
        })),
      )
      .returning({
        id: inventoryAdjustments.id,
        specId: inventoryAdjustments.specId,
        partnerId: inventoryAdjustments.partnerId,
      });
    const adjustmentOfKey = new Map(adjustments.map((a) => [stocktakeKey(a), a.id]));
    const children = input.rows.flatMap((row) =>
      row.aux.map((a) => ({
        adjustmentId: adjustmentOfKey.get(stocktakeKey(row))!,
        auxiliaryQuantityTypeId: a.typeId,
        name: typeOf.get(a.typeId)!.name,
        unitName: typeOf.get(a.typeId)!.unitName,
        before: a.before.toString(),
        after: a.after.toString(),
        delta: a.after.sub(a.before).toString(),
      })),
    );
    if (children.length > 0) await tx.insert(inventoryAdjustmentAuxiliaries).values(children);
    return { recorded: input.rows.length, stale: [] };
  });
}

async function adjustmentOf(db: Db, id: string) {
  const [row] = await db
    .select({
      id: inventoryAdjustments.id,
      version: inventoryAdjustments.version,
      reason: inventoryAdjustments.reason,
      specId: inventoryAdjustments.specId,
      partnerId: inventoryAdjustments.partnerId,
      before: inventoryAdjustments.quantityBefore,
      after: inventoryAdjustments.quantityAfter,
      memo: inventoryAdjustments.memo,
      partnerName: partners.name,
      specName: specs.name,
      specIsBase: specs.isBase,
      itemId: items.id,
      itemName: items.name,
      unitName: units.name,
      categoryId: itemCategories.id,
      split: itemCategories.splitInventoryBySupplier,
      allowsAux: itemCategories.allowsAuxiliaryQuantity,
    })
    .from(inventoryAdjustments)
    .innerJoin(specs, eq(specs.id, inventoryAdjustments.specId))
    .innerJoin(items, eq(items.id, specs.itemId))
    .innerJoin(units, eq(units.id, items.unitId))
    .innerJoin(itemCategories, eq(itemCategories.id, items.categoryId))
    .leftJoin(partners, eq(partners.id, inventoryAdjustments.partnerId))
    .where(eq(inventoryAdjustments.id, id));
  return row?.reason === "stocktake" ? row : undefined;
}

const recordedAux = (db: Db, adjustmentId: string) =>
  db
    .select({
      id: inventoryAdjustmentAuxiliaries.id,
      typeId: inventoryAdjustmentAuxiliaries.auxiliaryQuantityTypeId,
      name: inventoryAdjustmentAuxiliaries.name,
      unitName: inventoryAdjustmentAuxiliaries.unitName,
      before: inventoryAdjustmentAuxiliaries.before,
      after: inventoryAdjustmentAuxiliaries.after,
      sortOrder: auxiliaryQuantityTypes.sortOrder,
    })
    .from(inventoryAdjustmentAuxiliaries)
    .innerJoin(
      auxiliaryQuantityTypes,
      eq(auxiliaryQuantityTypes.id, inventoryAdjustmentAuxiliaries.auxiliaryQuantityTypeId),
    )
    .where(eq(inventoryAdjustmentAuxiliaries.adjustmentId, adjustmentId));

/** 修正のダイアログ。理由が棚卸でなければ null */
export async function getStocktake(id: string, db: Db = getDb()): Promise<StocktakeDetail | null> {
  const adj = await adjustmentOf(db, id);
  if (!adj) return null;
  const [recorded, types, balance] = await Promise.all([
    recordedAux(db, id),
    adj.allowsAux ? activeAuxTypes(db, [adj.categoryId]) : [],
    balanceOf(db, adj.specId, adj.split ? adj.partnerId : null),
  ]);
  const recordedIds = new Set(recorded.map((r) => r.typeId));
  const typeOf = new Map(types.map((t) => [t.typeId, t]));
  const aux = [
    // 今ある種類は今の名前・単位（修正で書き直すため）。停止中・区分から外れた種類は記録のまま
    ...recorded.map((r) => ({
      ...r,
      name: typeOf.get(r.typeId)?.name ?? r.name,
      unitName: typeOf.get(r.typeId)?.unitName ?? r.unitName,
      before: Decimal.parse(r.before),
      after: Decimal.parse(r.after),
      recorded: true,
    })),
    ...types
      .filter((t) => !recordedIds.has(t.typeId))
      .map((t) => ({ ...t, before: balance.aux(t.typeId), after: balance.aux(t.typeId), recorded: false })),
  ].sort((a, b) => a.sortOrder - b.sortOrder || NAME_ORDER.compare(a.name, b.name));
  return {
    id: adj.id,
    version: adj.version,
    itemId: adj.itemId,
    itemName: adj.itemName,
    unitName: adj.unitName,
    specId: adj.specId,
    partnerId: adj.partnerId,
    partnerName: adj.partnerName,
    specName: adj.specIsBase || adj.specName === BASE_SPEC_NAME || adj.specName === "" ? null : adj.specName,
    before: Decimal.parse(adj.before),
    after: Decimal.parse(adj.after),
    memo: adj.memo,
    aux: aux.map(({ typeId, name, unitName, before, after, recorded }) => ({
      typeId,
      name,
      unitName,
      before,
      after,
      recorded,
    })),
  };
}

/**
 * 後・差異（= 後 − 記録した前）を書き、メモは記録のまま（空なら「棚卸を修正」。WinUI と同じ）、付帯は種類ごとに書き換える。記録した種類の前は記録の値（入力の before は使わない）、
 * 記録に無い種類は入力の before で子行を足す。入力に無い記録済みの子行は残す（停止した種類の子行を消さない）。今ある種類の子行は名前・単位を今の値にする
 */
export async function updateStocktake(
  userId: string,
  input: z.output<typeof UpdateStocktakeInput>,
  db: Db = getDb(),
): Promise<void> {
  await runInTransaction(db, userId, async (tx) => {
    await bumpVersion(tx, inventoryAdjustments, input.id, input.version);
    const adj = await adjustmentOf(tx, input.id);
    if (!adj) throw notFound();
    const [recorded, types] = await Promise.all([
      recordedAux(tx, input.id),
      adj.allowsAux ? activeAuxTypes(tx, [adj.categoryId]) : [],
    ]);
    for (const a of input.aux) {
      const rec = recorded.find((r) => r.typeId === a.typeId);
      const t = types.find((x) => x.typeId === a.typeId);
      if (rec) {
        const before = Decimal.parse(rec.before);
        // 名前・単位は今の種類の値で書き直す（WinUI StocktakeDialog.ReadAuxiliaries）。停止中・区分から外れた種類は記録のまま
        await tx
          .update(inventoryAdjustmentAuxiliaries)
          .set({
            after: a.after.toString(),
            delta: a.after.sub(before).toString(),
            ...(t && { name: t.name, unitName: t.unitName }),
          })
          .where(eq(inventoryAdjustmentAuxiliaries.id, rec.id));
        continue;
      }
      if (!t) throw ruleViolation("付帯数量の種類がこの区分のものではありません。");
      await tx.insert(inventoryAdjustmentAuxiliaries).values({
        adjustmentId: input.id,
        auxiliaryQuantityTypeId: a.typeId,
        name: t.name,
        unitName: t.unitName,
        before: a.before.toString(),
        after: a.after.toString(),
        delta: a.after.sub(a.before).toString(),
      });
    }
    await tx
      .update(inventoryAdjustments)
      .set({
        quantityAfter: input.after.toString(),
        quantityDelta: input.after.sub(Decimal.parse(adj.before)).toString(),
        memo: adj.memo?.trim() ? adj.memo : STOCKTAKE_EDIT_MEMO,
      })
      .where(eq(inventoryAdjustments.id, input.id));
  });
}

/** 版を確かめて棚卸の行を消す（付帯の子行は cascade）。残は棚卸前に戻る */
export async function deleteStocktake(
  userId: string,
  input: z.output<typeof DeleteStocktakeInput>,
  db: Db = getDb(),
): Promise<void> {
  await runInTransaction(db, userId, async (tx) => {
    const rows = await tx
      .delete(inventoryAdjustments)
      .where(
        and(
          eq(inventoryAdjustments.id, input.id),
          eq(inventoryAdjustments.version, input.version),
          eq(inventoryAdjustments.reason, "stocktake"),
        ),
      )
      .returning({ id: inventoryAdjustments.id });
    if (rows.length === 0) throw conflict();
  });
}

/** まとめて棚卸の行: 在庫 ON の区分の残の行（残 0 も）。品目名 → 在庫 1 の内訳と同じ並び（仕入先なしが先頭、仕入先名 → 規格名）。
 * keys を渡すとそのキーの行だけ（絞り込みで隠れた行の棚卸前を読み直すため） */
export async function listStocktakeRows(
  filter: { categoryId: string | null; itemId: string | null; keyword: string; keys?: StocktakeKey[] },
  db: Db = getDb(),
): Promise<BulkStocktakeRow[]> {
  if (filter.keys?.length === 0) return [];
  const keys = filter.keys && new Set(filter.keys.map(stocktakeKey));
  const where: SQL = and(
    eq(itemCategories.tracksInventory, true),
    ...(filter.categoryId ? [eq(items.categoryId, filter.categoryId)] : []),
    ...(filter.itemId ? [eq(items.id, filter.itemId)] : []),
    ...(filter.keys
      ? [
          inArray(
            specs.id,
            filter.keys.map((k) => k.specId),
          ),
        ]
      : []),
  )!;
  const [rows, auxRows, stocktakeDate] = await Promise.all([
    db
      .select({
        specId: inventoryBalances.specId,
        partnerId: inventoryBalances.partnerId,
        quantity: inventoryBalances.quantity,
        partnerName: partners.name,
        specName: specs.name,
        specVisible: visibleSpec,
        itemId: items.id,
        itemName: items.name,
        unitName: units.name,
        categoryId: itemCategories.id,
        split: itemCategories.splitInventoryBySupplier,
        allowsAux: itemCategories.allowsAuxiliaryQuantity,
      })
      .from(inventoryBalances)
      .innerJoin(specs, eq(specs.id, inventoryBalances.specId))
      .innerJoin(items, eq(items.id, specs.itemId))
      .innerJoin(units, eq(units.id, items.unitId))
      .innerJoin(itemCategories, eq(itemCategories.id, items.categoryId))
      .leftJoin(partners, eq(partners.id, inventoryBalances.partnerId))
      .where(where),
    db
      .select({
        specId: inventoryBalanceAuxiliaries.specId,
        partnerId: inventoryBalanceAuxiliaries.partnerId,
        typeId: inventoryBalanceAuxiliaries.auxiliaryQuantityTypeId,
        quantity: inventoryBalanceAuxiliaries.quantity,
      })
      .from(inventoryBalanceAuxiliaries)
      .innerJoin(specs, eq(specs.id, inventoryBalanceAuxiliaries.specId))
      .innerJoin(items, eq(items.id, specs.itemId))
      .innerJoin(itemCategories, eq(itemCategories.id, items.categoryId))
      .where(where),
    lastStocktakeDates(db, where),
  ]);
  const types = await activeAuxTypes(db, [...new Set(rows.filter((r) => r.allowsAux).map((r) => r.categoryId))]);
  const auxOf = new Map(auxRows.map((a) => [`${stocktakeKey(a)}:${a.typeId}`, Decimal.parse(a.quantity)]));

  const q = filter.keyword.toLowerCase();
  return rows
    .map((r) => {
      const specName = r.specVisible ? r.specName : null;
      const key = stocktakeKey(r);
      return {
        specName,
        row: {
          key,
          itemId: r.itemId,
          itemName: r.itemName,
          unitName: r.unitName,
          label: breakdownLabel("item", { partnerName: r.partnerName, split: r.split, specName }),
          specId: r.specId,
          partnerId: r.partnerId,
          quantity: Decimal.parse(r.quantity),
          aux: (r.allowsAux ? types.filter((t) => t.categoryId === r.categoryId) : []).map((t) => ({
            typeId: t.typeId,
            name: t.name,
            unitName: t.unitName,
            quantity: auxOf.get(`${key}:${t.typeId}`) ?? Decimal.ZERO,
          })),
          lastStocktakeDate: stocktakeDate(r.specId, r.partnerId),
        } satisfies BulkStocktakeRow,
        partnerName: r.partnerName,
      };
    })
    .filter((x) => !keys || keys.has(x.row.key))
    .filter((x) => !q || [x.row.itemName, x.row.label].some((v) => v.toLowerCase().includes(q)))
    .sort(
      (a, b) =>
        NAME_ORDER.compare(a.row.itemName, b.row.itemName) ||
        a.row.itemId.localeCompare(b.row.itemId) ||
        byName(a.partnerName, b.partnerName) ||
        byName(a.specName ?? "", b.specName ?? ""),
    )
    .map((x) => x.row);
}
