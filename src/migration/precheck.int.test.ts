// 責務: 移行の前の確認（設計 §6.5）を代表データで確かめる（ロールバックで後片付け）
import { sql } from "drizzle-orm";
import { expect, test } from "vitest";

import type { Db } from "@/platform/db/client";
import { withRollback } from "@/testing/with-rollback";

import { insertLegacySample, LegacySampleIds as I, truncatePublic } from "./fixtures/legacy-sample";
import { precheck, type PrecheckItem } from "./precheck";

const q = (db: Db, query: string) => db.execute(sql.raw(query));
/** 0 でない項目だけを { 名前: 件数 } にする */
const nonZero = (items: PrecheckItem[]) =>
  Object.fromEntries(items.filter((i) => i.count).map((i) => [i.name, i.count]));

async function prepare(db: Db) {
  await truncatePublic(db);
  await insertLegacySample(db);
}

test("サンプルでは blocking がすべて 0。info に報告だけの項目が出る", async () => {
  await withRollback(async (db) => {
    await prepare(db);
    const report = await precheck(db);
    expect(nonZero(report.blocking)).toEqual({});
    expect(report.blocking.length).toBeGreaterThan(10);
    expect(report.info.map((i) => i.name)).toEqual([
      "purchase_header_partner_null",
      "adjustment_category_print_spec_forced_off",
      "number_sequence_behind",
      "print_layout_missing_lines",
      "allocation_negative_infinity",
      "sales_unsettled_no_lines",
    ]);
    expect(nonZero(report.info)).toEqual({
      number_sequence_behind: 1,
      print_layout_missing_lines: 1,
      allocation_negative_infinity: 1,
    });
  });
});

test("明細 0 行の未算入の販売 → info の sales_unsettled_no_lines が 1。取消（is_void）の版なら 0", async () => {
  await withRollback(async (db) => {
    await prepare(db);
    await q(db, `DELETE FROM legacy.sales_lines WHERE id = '${I.salesVoidRev2Line}'`);
    expect(nonZero((await precheck(db)).info).sales_unsettled_no_lines).toBeUndefined();
    await q(db, `UPDATE legacy.sales_document_revisions SET is_void = false WHERE id = '${I.salesVoidRev2}'`);
    const report = await precheck(db);
    expect(nonZero(report.blocking)).toEqual({});
    expect(nonZero(report.info).sales_unsettled_no_lines).toBe(1);
  });
});

test("仕入のリビジョンの is_latest が 2 件 → blocking の該当が 1", async () => {
  await withRollback(async (db) => {
    await prepare(db);
    // 旧の部分 unique 索引があると 2 件にできないので外す（ロールバックで戻る）
    await q(db, `DROP INDEX legacy.ix_purchase_document_revisions_latest`);
    await q(db, `UPDATE legacy.purchase_document_revisions SET is_latest = true WHERE id = '${I.purchaseRev1}'`);
    expect(nonZero((await precheck(db)).blocking)).toEqual({ purchase_latest_revision: 1 });
  });
});

test("相殺の is_latest の世代が最大の世代番号でない → blocking が 1", async () => {
  await withRollback(async (db) => {
    await prepare(db);
    await q(
      db,
      `UPDATE legacy.settlement_offset_generations SET is_latest = false WHERE id = '${I.offsetGeneration2}'`,
    );
    await q(db, `UPDATE legacy.settlement_offset_generations SET is_latest = true WHERE id = '${I.offsetGeneration1}'`);
    expect(nonZero((await precheck(db)).blocking)).toEqual({ offset_latest_generation: 1 });
  });
});

test("最新の請求／支払の参照と伝票の current_settlement_unit_id が食い違う → blocking が 1", async () => {
  await withRollback(async (db) => {
    await prepare(db);
    await q(db, `UPDATE legacy.purchase_documents SET current_settlement_unit_id = NULL WHERE id = '${I.purchase}'`);
    expect(nonZero((await precheck(db)).blocking)).toEqual({ settlement_refs_mismatch: 1 });
  });
});

test("最新のリビジョンがリビジョン番号の最大でない → blocking が 1", async () => {
  await withRollback(async (db) => {
    await prepare(db);
    await q(db, `UPDATE legacy.purchase_document_revisions SET is_latest = false WHERE id = '${I.purchaseRev2}'`);
    await q(db, `UPDATE legacy.purchase_document_revisions SET is_latest = true WHERE id = '${I.purchaseRev1}'`);
    const blocking = nonZero((await precheck(db)).blocking);
    expect(blocking.latest_revision_not_max).toBe(1);
    expect(blocking.purchase_latest_revision).toBeUndefined();
  });
});

test("未確定に当たらない清算数量の 0（収穫）→ blocking が 1（数量 ≠ 0 の CHECK に当たるため）", async () => {
  await withRollback(async (db) => {
    await prepare(db);
    await q(db, `UPDATE legacy.purchase_lines SET quantity = 0, line_amount = 0 WHERE id = '${I.harvestLine}'`);
    expect(nonZero((await precheck(db)).blocking)).toEqual({ zero_quantity_not_unconfirmed: 1 });
  });
});

test("旧に例外単価がある → blocking の unit_price_exceptions が 1。最新の明細が使っていれば applied_unit_price_lines も 1", async () => {
  await withRollback(async (db) => {
    await prepare(db);
    await q(
      db,
      `INSERT INTO legacy.unit_price_exceptions (id, partner_id, spec_id, effective_from, purchase_unit_price, sales_unit_price)
       VALUES ('${I.unitPriceException}', '${I.partnerSupplier}', '${I.specWeight}', '2026-01-01', 100, 150)`,
    );
    expect(nonZero((await precheck(db)).blocking)).toEqual({ unit_price_exceptions: 1 });
    await q(
      db,
      `UPDATE legacy.purchase_lines SET applied_unit_price_id = '${I.unitPriceException}' WHERE id = '${I.purchaseLine1}'`,
    );
    expect(nonZero((await precheck(db)).blocking)).toEqual({ unit_price_exceptions: 1, applied_unit_price_lines: 1 });
  });
});

test("新の unique・CHECK に当たる行（税率・自社・sort_order の重なり・印影の桁）と、印字を OFF にする調整項目を数える", async () => {
  await withRollback(async (db) => {
    await prepare(db);
    await q(db, `UPDATE legacy.consumption_tax_rates SET rate_percent = 100 WHERE id = '${I.rateStandard}'`);
    await q(db, `UPDATE legacy.partners SET is_system_company = true WHERE id = '${I.partnerCustomer}'`);
    await q(db, `UPDATE legacy.sales_lines SET sort_order = 0 WHERE id = '${I.salesLineNoSurcharge}'`);
    await q(db, `UPDATE legacy.company_profiles SET seal_size_mm = 21.555`);
    await q(
      db,
      `INSERT INTO legacy.item_categories (id, name, tracks_inventory, split_inventory_by_supplier, allows_surcharge,
         allows_auxiliary_quantity, uses_specs, default_tax_category_id, purchase_pricing_mode,
         requires_strict_inbound_quantity, is_suspended, allows_settlement_adjustment, print_spec_on_documents)
       VALUES ('00000000-0000-4000-8000-000000000299', '調整', false, false, false, false, false, '${I.taxStandard}', 0,
         false, false, true, true)`,
    );
    const report = await precheck(db);
    expect(nonZero(report.blocking)).toEqual({
      tax_rate_range: 1,
      system_company_partners: 1,
      line_sort_order_duplicate: 1,
      seal_size_range: 1,
    });
    expect(nonZero(report.info).adjustment_category_print_spec_forced_off).toBe(1);
  });
});

test("同じ (請求, 支払) の生きた相殺が 2 本 → blocking が 1。片方が取消なら 0", async () => {
  await withRollback(async (db) => {
    await prepare(db);
    await q(
      db,
      `INSERT INTO legacy.settlement_entries (id, kind, entry_date, primary_partner_id, amount, is_cancelled,
        receivable_unit_id, payable_unit_id, created_at)
       SELECT '${I.entryDuplicate}', kind, entry_date, primary_partner_id, amount, false, receivable_unit_id,
         payable_unit_id, created_at FROM legacy.settlement_entries WHERE id = '${I.offset}'`,
    );
    await q(
      db,
      `INSERT INTO legacy.settlement_offset_generations (id, entry_id, generation_number, amount, is_latest)
       VALUES ('${I.offsetDuplicateGeneration}', '${I.entryDuplicate}', 1, 10, true)`,
    );
    expect(nonZero((await precheck(db)).blocking)).toEqual({ offset_live_pair_duplicate: 1 });
    await q(db, `UPDATE legacy.settlement_entries SET is_cancelled = true WHERE id = '${I.entryDuplicate}'`);
    expect(nonZero((await precheck(db)).blocking)).toEqual({});
  });
});

test("同じ元の生きた繰越が 2 本 → blocking が 1。片方が取消なら 0", async () => {
  await withRollback(async (db) => {
    await prepare(db);
    await q(
      db,
      `INSERT INTO legacy.settlement_entries (id, kind, entry_date, primary_partner_id, amount, is_cancelled,
        carryover_from_unit_id, carryover_to_unit_id, created_at)
       SELECT '${I.entryDuplicate}', kind, entry_date, primary_partner_id, amount, false, carryover_from_unit_id,
         carryover_to_unit_id, created_at FROM legacy.settlement_entries WHERE id = '${I.carryover}'`,
    );
    expect(nonZero((await precheck(db)).blocking)).toEqual({ carryover_live_from_duplicate: 1 });
    await q(db, `UPDATE legacy.settlement_entries SET is_cancelled = true WHERE id = '${I.entryDuplicate}'`);
    expect(nonZero((await precheck(db)).blocking)).toEqual({});
  });
});

test("削除した請求（最新のリビジョンが is_void）に生きた繰越が 1 本 → blocking が 1。繰越が取消なら 0", async () => {
  await withRollback(async (db) => {
    await prepare(db);
    await q(db, `UPDATE legacy.settlement_unit_revisions SET is_void = true WHERE id = '${I.invoice2Rev1}'`);
    expect(nonZero((await precheck(db)).blocking)).toEqual({ void_unit_live_offset_carryover: 1 });
    await q(db, `UPDATE legacy.settlement_entries SET is_cancelled = true WHERE id = '${I.carryover}'`);
    expect(nonZero((await precheck(db)).blocking)).toEqual({});
  });
});

test("繰越の primary_partner_id が元か先の請求の取引先と違う → blocking が 1。繰越が取消なら 0", async () => {
  await withRollback(async (db) => {
    await prepare(db);
    expect(nonZero((await precheck(db)).blocking)).toEqual({});
    await q(
      db,
      `UPDATE legacy.settlement_entries SET primary_partner_id = '${I.partnerSupplier}' WHERE id = '${I.carryover}'`,
    );
    expect(nonZero((await precheck(db)).blocking)).toEqual({ carryover_partner_mismatch: 1 });
    await q(db, `UPDATE legacy.settlement_entries SET is_cancelled = true WHERE id = '${I.carryover}'`);
    expect(nonZero((await precheck(db)).blocking)).toEqual({});
  });
});
