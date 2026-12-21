// 責務: ホームの「今月の流れ」の読み取りを実 Postgres で確かめる（仕入・収穫・販売・取消・今日より後の伝票）。日付は他のテストと重ならない 2071
import { expect, test } from "vitest";

import type { DateOnly } from "@/core/primitives";
import { saveHarvest, savePurchase } from "@/features/purchases";
import {
  harvestForm,
  harvestLine,
  insertSale,
  lineForm,
  purchaseForm,
  seedCategory,
  seedHarvestCategory,
  seedPartner,
  USER,
} from "@/testing/purchase-fixtures";
import { withRollback } from "@/testing/with-rollback";

import { readHomeFlow } from "./home-flow";

const TODAY = "2071-03-15" as DateOnly;
const number = () => `S-${crypto.randomUUID().slice(0, 8)}`;

test("仕入に収穫を含め、販売は取消を数えない。今日より後と先々月は入れない。外税と内税を分けて持つ", async () => {
  await withRollback(async (db) => {
    const k = await seedCategory(db);
    const supplier = await seedPartner(db);
    const customer = await seedPartner(db, { isSupplier: false, isCustomer: true });
    const purchase = (purchaseDate: string, unitPrice: string, mode: "exclusive" | "inclusive" = "exclusive") =>
      savePurchase(
        USER,
        purchaseForm({
          categoryId: k.categoryId,
          partnerId: supplier,
          purchaseDate,
          lines: [lineForm({ specId: k.specId, quantity: "1", unitPrice, unitPriceTaxMode: mode })],
        }),
        db,
      );
    await purchase("2071-03-02", "1000");
    await purchase("2071-03-10", "500", "inclusive");
    await purchase("2071-03-16", "9000"); // 今日より後
    await purchase("2071-02-28", "700"); // 先月の月末
    await purchase("2071-01-31", "9000"); // 先々月
    const h = await seedHarvestCategory(db);
    await saveHarvest(
      USER,
      harvestForm({
        purchaseDate: "2071-03-15",
        lines: [harvestLine({ specId: h.specId, quantity: "2", unitPrice: "100" })],
      }),
      db,
    );
    const sale = (salesDate: string, unitPrice: string, voided = false) =>
      insertSale(db, { documentNumber: number(), salesDate, customerId: customer, voided }, [
        { specId: k.specId, sourcePartnerId: supplier, quantity: "1", unitPrice },
      ]);
    await sale("2071-03-05", "3000");
    await sale("2071-03-06", "9000", true); // 取消

    const f = await readHomeFlow(TODAY, db);
    expect(f.purchase.total).toBe(1000 + 500 + 200);
    expect(f.purchase.points[14]).toEqual({ day: 15, current: 1700, previous: 0, ex: 1200, inc: 500 });
    expect(f.purchase.points[15]).toMatchObject({ day: 16, current: null });
    expect(f.purchase.previousSameDay).toBe(0);
    expect(f.purchase.points[27]).toMatchObject({ day: 28, previous: 700 });
    expect(f.sales.total).toBe(3000);
    expect(f.sales.points[5]).toMatchObject({ day: 6, current: 3000, ex: 3000, inc: 0 });
    expect(f.yMax).toBe(3000);
  });
});
