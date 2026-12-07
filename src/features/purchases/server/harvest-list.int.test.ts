// 責務: 収穫一覧（絞り込み・並び・明細の見出し・全ページの合計・品目：規格ごとの数量）を実 Postgres で確かめる（ロールバックで後片付け）
import { describe, expect, it } from "vitest";

import { harvestForm, harvestLine, seedHarvestCategory, seedSpec, USER } from "@/testing/purchase-fixtures";
import { withRollback } from "@/testing/with-rollback";

import { defaultHarvestFilter, specQuantityText, type HarvestListFilter } from "../rules/harvest-list";
import { summaryText } from "../rules/purchase-list";
import { deleteHarvest } from "./delete-purchase";
import { listHarvests } from "./harvest-list";
import { saveHarvest } from "./save-harvest";

const filter = (o: Partial<HarvestListFilter> = {}): HarvestListFilter => ({
  ...defaultHarvestFilter("2093-01-15"),
  ...o,
});
describe("listHarvests", () => {
  it("期間・区分・品目：規格・キーワードで絞り、合計は全ページ分、品目：規格ごとの数量（0 は出さない）、取消は出ない", () =>
    withRollback(async (db) => {
      const a = await seedHarvestCategory(db);
      const a2 = await seedSpec(db, a.categoryId, a.unitId);
      const b = await seedHarvestCategory(db);
      const zero = await seedSpec(db, b.categoryId, b.unitId);
      const save = (purchaseDate: string, lines: ReturnType<typeof harvestLine>[], memo: string | null = null) =>
        saveHarvest(USER, harvestForm({ purchaseDate, memo, lines }), db);

      const h1 = await save("2093-01-10", [
        harvestLine({ specId: a.specId, quantity: "3", unitPrice: "33.5" }),
        harvestLine({ specId: b.specId, quantity: "2", unitPrice: "100", unitPriceTaxMode: "inclusive" }),
      ]);
      const h2 = await save("2093-01-20", [harvestLine({ specId: a2, quantity: "1.25", unitPrice: "0" })], "100%_済");
      // 打ち消し合って 0 になる組は合計に出さない
      const h3 = await save("2093-01-20", [
        harvestLine({ specId: zero, quantity: "5", unitPrice: "0" }),
        harvestLine({ specId: zero, quantity: "-5", unitPrice: "0" }),
      ]);
      await save("2093-02-01", [harvestLine({ specId: a.specId, quantity: "9" })]);
      const voided = await save("2093-01-05", [harvestLine({ specId: a.specId, quantity: "7" })]);
      await deleteHarvest(USER, { id: voided.id, version: 1 }, db);

      const all = await listHarvests(filter(), db);
      expect(all.hasNext).toBe(false);
      // 収穫日 降順 → 収穫番号 降順
      expect(all.rows.map((r) => r.id)).toEqual([h3.id, h2.id, h1.id]);
      expect(summaryText(all.summary)).toBe("3 件 / 外税 100 円／内税 200 円");
      expect(all.specTotals.map(specQuantityText)).toHaveLength(3);
      const row1 = all.rows[2];
      expect(row1).toMatchObject({
        documentNumber: h1.documentNumber,
        purchaseDate: "2093-01-10",
        deliveryDate: null,
        totalLines: ["外税 100 円", "内税 200 円"],
      });
      expect(row1.details).toHaveLength(2);
      expect(row1.details[0].title).toMatch(/^区分T-\S+ 品目T-\S+$/);
      expect(row1.details[0].caption).toMatch(/^3単位T-/);

      const quantities = Object.fromEntries(all.specTotals.map((t) => [t.label, t.quantity.toKey()]));
      expect(Object.values(quantities).sort()).toEqual(["1.25", "2", "3"]);

      // 区分・品目：規格
      expect((await listHarvests(filter({ categoryId: a.categoryId }), db)).rows.map((r) => r.id)).toEqual([
        h2.id,
        h1.id,
      ]);
      const bySpec = await listHarvests(filter({ categoryId: a.categoryId, specId: a2 }), db);
      expect(bySpec.rows.map((r) => r.id)).toEqual([h2.id]);
      expect(bySpec.specTotals.map((t) => t.quantity.toKey())).toEqual(["1.25"]);

      // キーワード: 収穫番号・品目名・メモ。% と _ は文字
      expect((await listHarvests(filter({ q: h1.documentNumber }), db)).rows.map((r) => r.id)).toEqual([h1.id]);
      expect((await listHarvests(filter({ q: "0%_" }), db)).rows.map((r) => r.id)).toEqual([h2.id]);
      expect((await listHarvests(filter({ q: "%" }), db)).rows.map((r) => r.id)).toEqual([h2.id]);
      const [a2Row] = (await listHarvests(filter({ categoryId: a.categoryId, specId: a2 }), db)).rows;
      const a2Item = a2Row.details[0].title.split(" ")[1];
      expect((await listHarvests(filter({ q: a2Item }), db)).rows.map((r) => r.id)).toEqual([h2.id]);

      // 期間
      expect((await listHarvests(filter({ from: "2093-02-01", to: "2093-02-28" }), db)).summary.count).toBe(1);
    }));

  it("50 件ずつ。合計は全ページ分", () =>
    withRollback(async (db) => {
      const a = await seedHarvestCategory(db);
      for (let i = 0; i < 51; i++)
        await saveHarvest(
          USER,
          harvestForm({
            purchaseDate: "2093-01-10",
            lines: [harvestLine({ specId: a.specId, quantity: "1", unitPrice: "1" })],
          }),
          db,
        );
      const p1 = await listHarvests(filter(), db);
      expect(p1.rows).toHaveLength(50);
      expect(p1.hasNext).toBe(true);
      expect(p1.rows[0].documentNumber).toBe("H-209301-051");
      expect(p1.summary).toMatchObject({ count: 51, taxExcluded: 51 });
      expect(p1.specTotals.map((t) => t.quantity.toKey())).toEqual(["51"]);
      const p2 = await listHarvests(filter({ page: 2 }), db);
      expect(p2.rows.map((r) => r.documentNumber)).toEqual(["H-209301-001"]);
      expect(p2.hasNext).toBe(false);
    }));
});
