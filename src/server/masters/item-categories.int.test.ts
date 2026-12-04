// 責務: 区分一覧の読み取りを実 Postgres で確かめる（WinUI 版 docker の DB。ロールバックで後片付け）
import { expect, test } from "vitest";

import { itemCategories, taxCategories } from "@/db/schema";
import { withRollback } from "@/server/test-db";

import { listItemCategories } from "./item-categories";

test("区分は並び順、同じ並び順なら名前の順で、停止中も返す", async () => {
  await withRollback(async (db) => {
    const [tax] = await db.select({ id: taxCategories.id }).from(taxCategories).limit(1);
    const row = (name: string, sortOrder: number, isSuspended = false) => ({
      id: crypto.randomUUID(),
      name,
      sortOrder,
      isSuspended,
      tracksInventory: true,
      splitInventoryBySupplier: false,
      allowsSurcharge: false,
      allowsAuxiliaryQuantity: false,
      usesSpecs: true,
      defaultTaxCategoryId: tax.id,
      purchasePricingMode: 0,
      requiresStrictInboundQuantity: false,
    });
    await db
      .insert(itemCategories)
      .values([row("テスト区分B", 9001), row("テスト区分A", 9001), row("テスト区分C", 9000, true)]);

    const result = await listItemCategories(db);

    expect(result.slice(-3).map(({ name, sortOrder, isSuspended }) => ({ name, sortOrder, isSuspended }))).toEqual([
      { name: "テスト区分C", sortOrder: 9000, isSuspended: true },
      { name: "テスト区分A", sortOrder: 9001, isSuspended: false },
      { name: "テスト区分B", sortOrder: 9001, isSuspended: false },
    ]);
  });
});
