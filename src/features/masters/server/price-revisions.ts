// 責務: 規格の単価の改定（単価表）の読み書き。改定ごとの version で止め、セルの保存は 1 トランザクション（設計 §4.1–4.3）
import "server-only";

import { and, asc, eq, inArray } from "drizzle-orm";

import type { DateOnly } from "@/core/primitives";
import { getDb, type Db } from "@/platform/db/client";
import { itemCategories, items, priceRevisionLines, priceRevisions, specs } from "@/platform/db/schema";
import { BusinessError, conflict, notFound } from "@/platform/errors";
import { runInTransaction } from "@/platform/tx/run-in-transaction";
import { bumpVersion } from "@/platform/tx/version";

import type {
  CreatePriceRevisionInput,
  RemovePriceRevisionInput,
  SavePriceCellsInput,
  UpdatePriceRevisionInput,
} from "../rules/price-revision";
import { guardUnique } from "./guard-unique";

export type PriceRevisionColumn = { id: string; effectiveFrom: DateOnly; memo: string | null; version: number };
export type PriceTableRow = {
  specId: string;
  itemName: string;
  /** 裏の規格（規格を使わない区分）は null */
  specName: string | null;
  isSuspended: boolean;
  /** revisions と同じ並び（古い順）。空欄は null */
  purchase: (number | null)[];
  sales: (number | null)[];
};
export type PriceTableData = {
  revisions: PriceRevisionColumn[];
  rows: PriceTableRow[];
  categoryOptions: { id: string; name: string; isSuspended: boolean }[];
};

const guardSameDate = <T>(run: () => Promise<T>) =>
  guardUnique(
    {
      price_revisions_effective_from_key: {
        field: "effectiveFrom",
        message: "同じ日付の改定があります。",
      },
    },
    run,
  );
const orNull = (s: string) => (s === "" ? null : s);

/** 停止中は includeSuspended のときだけ。並びは区分 → 品目 → 規格。規格を使う区分は裏の規格を出さず、使わない区分は裏の規格だけ */
export async function getPriceTable(
  filter: { categoryId: string | null; includeSuspended: boolean },
  db: Db = getDb(),
): Promise<PriceTableData> {
  const revisions = await db
    .select({
      id: priceRevisions.id,
      effectiveFrom: priceRevisions.effectiveFrom,
      memo: priceRevisions.memo,
      version: priceRevisions.version,
    })
    .from(priceRevisions)
    .orderBy(asc(priceRevisions.effectiveFrom));
  const categoryOptions = await db
    .select({ id: itemCategories.id, name: itemCategories.name, isSuspended: itemCategories.isSuspended })
    .from(itemCategories)
    .orderBy(asc(itemCategories.sortOrder), asc(itemCategories.name));

  const specRows = await db
    .select({
      specId: specs.id,
      itemName: items.name,
      specName: specs.name,
      isBase: specs.isBase,
      usesSpecs: itemCategories.usesSpecs,
      suspended: { c: itemCategories.isSuspended, i: items.isSuspended, s: specs.isSuspended },
    })
    .from(specs)
    .innerJoin(items, eq(items.id, specs.itemId))
    .innerJoin(itemCategories, eq(itemCategories.id, items.categoryId))
    .where(filter.categoryId ? eq(itemCategories.id, filter.categoryId) : undefined)
    .orderBy(
      asc(itemCategories.sortOrder),
      asc(itemCategories.name),
      asc(items.sortOrder),
      asc(items.name),
      asc(specs.sortOrder),
      asc(specs.name),
    );
  const lines = await db.select().from(priceRevisionLines);
  const cell = new Map(lines.map((l) => [`${l.revisionId}/${l.specId}`, l]));

  const rows = specRows
    .filter((r) => r.isBase !== r.usesSpecs)
    .filter((r) => filter.includeSuspended || !(r.suspended.c || r.suspended.i || r.suspended.s))
    .map((r) => ({
      specId: r.specId,
      itemName: r.itemName,
      specName: r.isBase ? null : r.specName,
      isSuspended: r.suspended.c || r.suspended.i || r.suspended.s,
      purchase: revisions.map((v) => cell.get(`${v.id}/${r.specId}`)?.purchaseUnitPrice ?? null),
      sales: revisions.map((v) => cell.get(`${v.id}/${r.specId}`)?.salesUnitPrice ?? null),
    }));
  return { revisions, rows, categoryOptions };
}

export async function createPriceRevision(
  userId: string,
  input: CreatePriceRevisionInput,
  db: Db = getDb(),
): Promise<{ id: string }> {
  return guardSameDate(() =>
    runInTransaction(db, userId, async (tx) => {
      const [row] = await tx
        .insert(priceRevisions)
        .values({ effectiveFrom: input.effectiveFrom, memo: orNull(input.memo) })
        .returning({ id: priceRevisions.id });
      return row;
    }),
  );
}

export async function updatePriceRevision(
  userId: string,
  input: UpdatePriceRevisionInput,
  db: Db = getDb(),
): Promise<void> {
  await guardSameDate(() =>
    runInTransaction(db, userId, async (tx) => {
      // 同時の削除と合わせて「最後の 1 件」が消えないよう、全改定をロックする
      await tx.select({ id: priceRevisions.id }).from(priceRevisions).for("update");
      await bumpVersion(tx, priceRevisions, input.id, input.version);
      await tx
        .update(priceRevisions)
        .set({ effectiveFrom: input.effectiveFrom, memo: orNull(input.memo) })
        .where(eq(priceRevisions.id, input.id));
    }),
  );
}

/** 中身ごと消す。そのとき日付が一番古い改定は消せない（単価の無い規格ができるため） */
export async function removePriceRevision(
  userId: string,
  input: RemovePriceRevisionInput,
  db: Db = getDb(),
): Promise<void> {
  await runInTransaction(db, userId, async (tx) => {
    const all = await tx
      .select({ id: priceRevisions.id, version: priceRevisions.version })
      .from(priceRevisions)
      .orderBy(asc(priceRevisions.effectiveFrom))
      .for("update");
    const target = all.find((r) => r.id === input.id);
    if (!target) throw notFound();
    if (target.version !== input.version) throw conflict();
    if (all[0].id === input.id) throw new BusinessError("rule_violation", "一番古い改定は消せません。");
    await tx.delete(priceRevisionLines).where(eq(priceRevisionLines.revisionId, input.id));
    await tx.delete(priceRevisions).where(eq(priceRevisions.id, input.id));
  });
}

/** 改定ごとに version で止めてセルを書く。2 つとも null なら中身の行を消す。規格・改定が無ければ notFound */
export async function savePriceCells(userId: string, input: SavePriceCellsInput, db: Db = getDb()): Promise<void> {
  await runInTransaction(db, userId, async (tx) => {
    const specIds = [...new Set(input.revisions.flatMap((r) => r.cells.map((c) => c.specId)))];
    if (specIds.length > 0) {
      const found = await tx.select({ id: specs.id }).from(specs).where(inArray(specs.id, specIds));
      if (found.length !== specIds.length) throw notFound();
    }
    const known = await tx
      .select({ id: priceRevisions.id })
      .from(priceRevisions)
      .where(
        inArray(
          priceRevisions.id,
          input.revisions.map((r) => r.id),
        ),
      );
    if (known.length !== input.revisions.length) throw notFound();

    // 同時の保存でロックの順が食い違わないよう id 順に処理する
    for (const rev of [...input.revisions].sort((x, y) => x.id.localeCompare(y.id))) {
      await bumpVersion(tx, priceRevisions, rev.id, rev.version);
      for (const c of rev.cells) {
        if (c.purchaseUnitPrice === null && c.salesUnitPrice === null) {
          await tx
            .delete(priceRevisionLines)
            .where(and(eq(priceRevisionLines.revisionId, rev.id), eq(priceRevisionLines.specId, c.specId)));
          continue;
        }
        const values = { purchaseUnitPrice: c.purchaseUnitPrice, salesUnitPrice: c.salesUnitPrice };
        await tx
          .insert(priceRevisionLines)
          .values({ revisionId: rev.id, specId: c.specId, ...values })
          .onConflictDoUpdate({
            target: [priceRevisionLines.revisionId, priceRevisionLines.specId],
            set: values,
          });
      }
    }
  });
}
