// 責務: 税率区分と消費税率の世代の読み書き（一覧・詳細・作る・直す・停止・並べ替え・世代の追加／編集／取り消し）
import "server-only";

import { and, asc, desc, eq, sql } from "drizzle-orm";

import { Decimal } from "@/core/decimal";
import type { DateOnly } from "@/core/primitives";
import { getDb, type Db } from "@/platform/db/client";
import { consumptionTaxRates, taxCategories } from "@/platform/db/schema";
import { BusinessError } from "@/platform/errors";
import { runInTransaction } from "@/platform/tx/run-in-transaction";
import { bumpVersion } from "@/platform/tx/version";

import {
  appliedTaxRateLabel,
  classifyGeneration,
  currentFrom,
  formatPercent,
  isInitialGeneration,
  SEEDED_TAX_CATEGORY_IDS,
  type GenerationStatus,
} from "../rules/generations";
import type { SetSuspendedInput } from "../rules/master-input";
import type {
  CreateTaxCategoryInput,
  RemoveTaxRateInput,
  TaxRateInput,
  UpdateTaxCategoryInput,
  UpdateTaxRateInput,
} from "../rules/tax-input";
import { duplicateName, guardUnique } from "./guard-unique";

type TaxCategoryRow = typeof taxCategories.$inferSelect;
export type TaxCategoryListItem = Pick<TaxCategoryRow, "id" | "name" | "isSuspended"> & { subtitle: string };
export type TaxRateRow = {
  id: string;
  ratePercent: string;
  effectiveFrom: DateOnly;
  label: string;
  status: GenerationStatus;
  canCancel: boolean;
};
export type TaxCategoryDetailData = Pick<TaxCategoryRow, "id" | "name" | "isZeroRate" | "isSuspended" | "version"> & {
  isSeeded: boolean;
  applied: string;
  rates: TaxRateRow[];
};

const guardName = <T>(run: () => Promise<T>) => guardUnique(duplicateName("tax_categories_name_key"), run);
const guardSameDay = <T>(run: () => Promise<T>) =>
  guardUnique(
    {
      consumption_tax_rates_tax_category_id_effective_from_key: {
        field: "effectiveFrom",
        message: "同じ税率区分で同じ適用開始日の消費税率が既にあります。",
      },
    },
    run,
  );

const ratesOf = (db: Db, taxCategoryId?: string) =>
  db
    .select({
      id: consumptionTaxRates.id,
      taxCategoryId: consumptionTaxRates.taxCategoryId,
      ratePercent: consumptionTaxRates.ratePercent,
      effectiveFrom: consumptionTaxRates.effectiveFrom,
    })
    .from(consumptionTaxRates)
    .where(taxCategoryId ? eq(consumptionTaxRates.taxCategoryId, taxCategoryId) : undefined)
    .orderBy(desc(consumptionTaxRates.effectiveFrom));

/** 停止中も返す。下の文言は適用中の税率（WinUI 版と同じ） */
export async function listTaxCategories(today: DateOnly, db: Db = getDb()): Promise<TaxCategoryListItem[]> {
  const [cats, rates] = await Promise.all([
    db.select().from(taxCategories).orderBy(asc(taxCategories.sortOrder), asc(taxCategories.name)),
    ratesOf(db),
  ]);
  return cats.map((c) => ({
    id: c.id,
    name: c.name,
    isSuspended: c.isSuspended,
    subtitle: appliedTaxRateLabel(
      c.isZeroRate,
      rates.filter((r) => r.taxCategoryId === c.id),
      today,
    ),
  }));
}

export async function getTaxCategory(
  id: string,
  today: DateOnly,
  db: Db = getDb(),
): Promise<TaxCategoryDetailData | null> {
  const [c] = await db.select().from(taxCategories).where(eq(taxCategories.id, id));
  if (!c) return null;
  const rates = await ratesOf(db, id);
  const dates = rates.map((r) => r.effectiveFrom);
  const current = currentFrom(dates, today);
  return {
    id: c.id,
    name: c.name,
    isZeroRate: c.isZeroRate,
    isSuspended: c.isSuspended,
    version: c.version,
    isSeeded: SEEDED_TAX_CATEGORY_IDS.includes(c.id),
    applied: appliedTaxRateLabel(c.isZeroRate, rates, today),
    rates: rates.map((r) => ({
      id: r.id,
      ratePercent: r.ratePercent,
      effectiveFrom: r.effectiveFrom,
      label: `${formatPercent(r.ratePercent)}%`,
      status: classifyGeneration(r.effectiveFrom, today, current),
      canCancel: !isInitialGeneration(r.effectiveFrom, dates),
    })),
  };
}

export async function createTaxCategory(
  userId: string,
  input: CreateTaxCategoryInput,
  db: Db = getDb(),
): Promise<{ id: string }> {
  return guardName(() =>
    runInTransaction(db, userId, async (tx) => {
      const [row] = await tx
        .insert(taxCategories)
        .values({
          name: input.name,
          isZeroRate: input.isZeroRate,
          sortOrder: sql`(select coalesce(max(${taxCategories.sortOrder}), -1) + 1 from ${taxCategories})`,
        })
        .returning({ id: taxCategories.id });
      return row;
    }),
  );
}

/** 種まきの区分は税率0% の旗を変えない。世代のある区分は 0% にできない（WinUI 版と同じ） */
export async function updateTaxCategory(
  userId: string,
  input: UpdateTaxCategoryInput,
  db: Db = getDb(),
): Promise<void> {
  await guardName(() =>
    runInTransaction(db, userId, async (tx) => {
      await bumpVersion(tx, taxCategories, input.id, input.version);
      const [current] = await tx
        .select({ isZeroRate: taxCategories.isZeroRate })
        .from(taxCategories)
        .where(eq(taxCategories.id, input.id));
      const isZeroRate = SEEDED_TAX_CATEGORY_IDS.includes(input.id) ? current.isZeroRate : input.isZeroRate;
      if (isZeroRate && (await ratesOf(tx, input.id)).length > 0)
        throw new BusinessError(
          "rule_violation",
          "消費税率の歴代がある区分は税率0%にできません。歴代を先にやめてください。",
        );
      await tx.update(taxCategories).set({ name: input.name, isZeroRate }).where(eq(taxCategories.id, input.id));
    }),
  );
}

export async function setTaxCategorySuspended(
  userId: string,
  input: SetSuspendedInput,
  db: Db = getDb(),
): Promise<void> {
  await runInTransaction(db, userId, async (tx) => {
    await bumpVersion(tx, taxCategories, input.id, input.version);
    await tx.update(taxCategories).set({ isSuspended: input.isSuspended }).where(eq(taxCategories.id, input.id));
  });
}

/** 渡した順に並び順を 0 から振り直す。version は見ず上げない（設計 §4.3） */
export async function reorderTaxCategories(userId: string, ids: string[], db: Db = getDb()): Promise<void> {
  await runInTransaction(db, userId, async (tx) => {
    for (const [i, id] of ids.entries())
      await tx.update(taxCategories).set({ sortOrder: i }).where(eq(taxCategories.id, id));
  });
}

/** 世代の操作は区分の version を上げて止める。税率0% の区分は世代を持たない */
async function lockCategoryForRates(tx: Db, taxCategoryId: string, categoryVersion: number) {
  await bumpVersion(tx, taxCategories, taxCategoryId, categoryVersion);
  const [c] = await tx
    .select({ name: taxCategories.name, isZeroRate: taxCategories.isZeroRate })
    .from(taxCategories)
    .where(eq(taxCategories.id, taxCategoryId));
  return c;
}

export async function addTaxRate(userId: string, input: TaxRateInput, db: Db = getDb()): Promise<void> {
  await guardSameDay(() =>
    runInTransaction(db, userId, async (tx) => {
      const c = await lockCategoryForRates(tx, input.taxCategoryId, input.categoryVersion);
      if (c.isZeroRate) throw new BusinessError("rule_violation", "税率0%の区分には消費税率の歴代を付けられません。");
      await tx.insert(consumptionTaxRates).values({
        taxCategoryId: input.taxCategoryId,
        ratePercent: input.ratePercent,
        effectiveFrom: input.effectiveFrom,
      });
    }),
  );
}

export async function updateTaxRate(userId: string, input: UpdateTaxRateInput, db: Db = getDb()): Promise<void> {
  await guardSameDay(() =>
    runInTransaction(db, userId, async (tx) => {
      await lockCategoryForRates(tx, input.taxCategoryId, input.categoryVersion);
      await tx
        .update(consumptionTaxRates)
        .set({ ratePercent: input.ratePercent, effectiveFrom: input.effectiveFrom })
        .where(and(eq(consumptionTaxRates.id, input.id), eq(consumptionTaxRates.taxCategoryId, input.taxCategoryId)));
    }),
  );
}

const sameNumber = (typed: string, rate: string) => {
  const t = typed.trim().replace(/%$/, "").trim();
  return /^\+?\d+(\.\d+)?$/.test(t) && Decimal.parse(t.replace(/^\+/, "")).eq(Decimal.parse(rate));
};

/** 初代は取り消せない。打った区分名とパーセンテージを照合してから消す（WinUI 版 DeleteTaxRateHistory） */
export async function removeTaxRate(userId: string, input: RemoveTaxRateInput, db: Db = getDb()): Promise<void> {
  await runInTransaction(db, userId, async (tx) => {
    const c = await lockCategoryForRates(tx, input.taxCategoryId, input.categoryVersion);
    const rates = await ratesOf(tx, input.taxCategoryId);
    const target = rates.find((r) => r.id === input.id);
    if (!target) throw new BusinessError("rule_violation", "その世代は見つかりません。開き直してください");
    if (
      isInitialGeneration(
        target.effectiveFrom,
        rates.map((r) => r.effectiveFrom),
      )
    )
      throw new BusinessError("rule_violation", "初代の消費税率は取り消しできません。");
    if (input.typedName.trim() !== c.name || !sameNumber(input.typedPercent, target.ratePercent))
      throw new BusinessError("invalid_input", "税率区分名とパーセンテージが一致しません。");
    await tx.delete(consumptionTaxRates).where(eq(consumptionTaxRates.id, input.id));
  });
}
