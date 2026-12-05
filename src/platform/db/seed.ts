// 責務: 出荷時の種まき（Q-039）。WinUI 版 PersistenceSeed.cs の HasData と SeedExpenseCategory の固定 ID をそのまま使う。何度流しても同じ（同じ ID・同じ名前があれば入れない）
// globalSetup と scripts/db-seed.mts が直接読むので、相対 import だけにする（@/ は plain Node で解決できない）
import type { Db } from "./client";
import {
  consumptionTaxRates,
  itemCategories,
  items,
  partners,
  roundingRules,
  specs,
  taxCategories,
  units,
} from "./schema";

const TAX_NON_TAXABLE = "12121212-1212-1212-1212-121212121201";
const TAX_REDUCED = "12121212-1212-1212-1212-121212121202";
const TAX_STANDARD = "12121212-1212-1212-1212-121212121203";
const UNIT_SHIKI = "11111111-1111-1111-1111-111111111116";
const CATEGORY_EXPENSES = "55555555-5555-5555-5555-555555555504";

// 並びが sort_order（1 始まり）。ID は 11111111-1111-1111-1111-1111111111NN（NN は並び順の 2 桁）
const UNIT_NAMES = [
  "kg",
  "本",
  "袋",
  "枚",
  "個",
  "箱",
  "ケース",
  "パック",
  "束",
  "g",
  "L",
  "m",
  "セット",
  "ロール",
  "缶",
  "式",
  "回",
  "人",
  "時間",
  "日",
  "台",
  "件",
  "km",
];

export async function seed(tx: Db): Promise<void> {
  await tx
    .insert(units)
    .values(
      UNIT_NAMES.map((name, i) => ({
        id: `11111111-1111-1111-1111-1111111111${String(i + 1).padStart(2, "0")}`,
        name,
        sortOrder: i + 1,
      })),
    )
    .onConflictDoNothing();

  await tx
    .insert(taxCategories)
    .values([
      { id: TAX_NON_TAXABLE, name: "非課税", isZeroRate: true, sortOrder: 1 },
      { id: TAX_REDUCED, name: "軽減税率", sortOrder: 2 },
      { id: TAX_STANDARD, name: "標準税率", sortOrder: 3 },
    ])
    .onConflictDoNothing();

  await tx
    .insert(consumptionTaxRates)
    .values([
      {
        id: "22222222-2222-2222-2222-222222222201",
        taxCategoryId: TAX_REDUCED,
        ratePercent: "8",
        effectiveFrom: "2019-10-01",
      },
      {
        id: "22222222-2222-2222-2222-222222222202",
        taxCategoryId: TAX_STANDARD,
        ratePercent: "10",
        effectiveFrom: "2019-10-01",
      },
    ])
    .onConflictDoNothing();

  await tx
    .insert(roundingRules)
    .values([
      { id: "33333333-3333-3333-3333-333333333301", target: "payable", method: "floor", effectiveFrom: "2020-01-01" },
      {
        id: "33333333-3333-3333-3333-333333333302",
        target: "receivable",
        method: "ceiling",
        effectiveFrom: "2020-01-01",
      },
    ])
    .onConflictDoNothing();

  // 諸経費は調整項目だけ ON、他のオプションは OFF（item_categories_settlement_adjustment_check）
  await tx
    .insert(itemCategories)
    .values({
      id: CATEGORY_EXPENSES,
      name: "諸経費",
      sortOrder: 1,
      defaultTaxCategoryId: TAX_STANDARD,
      allowsSettlementAdjustment: true,
    })
    .onConflictDoNothing();

  await tx
    .insert(items)
    .values([
      {
        id: "66666666-6666-6666-6666-666666666601",
        categoryId: CATEGORY_EXPENSES,
        name: "運送費",
        unitId: UNIT_SHIKI,
        sortOrder: 1,
      },
      {
        id: "66666666-6666-6666-6666-666666666602",
        categoryId: CATEGORY_EXPENSES,
        name: "手数料",
        unitId: UNIT_SHIKI,
        sortOrder: 2,
      },
    ])
    .onConflictDoNothing();

  await tx
    .insert(specs)
    .values([
      {
        id: "77777777-7777-7777-7777-777777777701",
        itemId: "66666666-6666-6666-6666-666666666601",
        name: "__BASE__",
        isBase: true,
        purchaseUnitPrice: 0,
        salesUnitPrice: 0,
      },
      {
        id: "77777777-7777-7777-7777-777777777702",
        itemId: "66666666-6666-6666-6666-666666666602",
        name: "__BASE__",
        isBase: true,
        purchaseUnitPrice: 0,
        salesUnitPrice: 0,
      },
    ])
    .onConflictDoNothing();

  // 自社（収穫の仕入先）。WinUI は HasData でなく起動時に作る（SyncSystemCompanyPartner）が、収穫に要るので種まきに含める
  await tx
    .insert(partners)
    .values({ id: "00000000-0000-0000-0000-000000000001", name: "自社", isSupplier: true, isSystemCompany: true })
    .onConflictDoNothing();
}
