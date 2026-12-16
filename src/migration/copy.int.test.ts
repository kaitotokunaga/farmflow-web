// 責務: legacy → public の移し替え（設計 §6.1〜6.4）を、代表データで確かめる（ロールバックで後片付け）
import { sql } from "drizzle-orm";
import { expect, test } from "vitest";

import type { Db } from "@/platform/db/client";
import { allocateSequence } from "@/platform/tx/number-sequence";
import { withRollback } from "@/testing/with-rollback";

import { copyDocuments } from "./copy-documents";
import { copyMasters } from "./copy-masters";
import { copyNumbering } from "./copy-numbering";
import { copySettlements } from "./copy-settlements";
import { insertLegacySample, LegacySampleIds as I, truncatePublic } from "./fixtures/legacy-sample";

const q = <T extends Record<string, unknown>>(db: Db, query: string) => db.execute<T>(sql.raw(query));
const one = async <T extends Record<string, unknown>>(db: Db, query: string) => (await q<T>(db, query))[0];

async function prepare(db: Db) {
  await truncatePublic(db);
  await insertLegacySample(db);
}

/** 伝票が請求／支払を指すので、請求／支払を先に移す */
async function copyAll(db: Db) {
  await copyMasters(db);
  await copySettlements(db);
  await copyDocuments(db);
  await copyNumbering(db);
}

test("行数: 旧と新が一致する（設計 §6.6）", async () => {
  await withRollback(async (db) => {
    await prepare(db);
    await copyAll(db);
    const pairs: [string, string][] = [
      ["legacy.partners", "partners"],
      ["legacy.units", "units"],
      ["legacy.tax_categories", "tax_categories"],
      ["legacy.consumption_tax_rates", "consumption_tax_rates"],
      ["legacy.rounding_rules", "rounding_rules"],
      ["legacy.item_categories", "item_categories"],
      ["legacy.surcharge_types", "surcharge_types"],
      ["legacy.auxiliary_quantity_types", "auxiliary_quantity_types"],
      ["legacy.items", "items"],
      ["legacy.specs", "specs"],
      ["legacy.company_profiles", "company_profile"],
      ["legacy.purchase_documents", "purchase_documents"],
      [
        "legacy.purchase_lines l JOIN legacy.purchase_document_revisions r ON r.id = l.revision_id AND r.is_latest",
        "purchase_lines",
      ],
      [
        "legacy.purchase_line_auxiliaries a JOIN legacy.purchase_lines l ON l.id = a.line_id JOIN legacy.purchase_document_revisions r ON r.id = l.revision_id AND r.is_latest",
        "purchase_line_auxiliaries",
      ],
      ["legacy.purchase_document_revisions", "purchase_document_versions"],
      ["legacy.sales_documents", "sales_documents"],
      [
        "legacy.sales_lines l JOIN legacy.sales_document_revisions r ON r.id = l.revision_id AND r.is_latest",
        "sales_lines",
      ],
      ["legacy.sales_document_revisions", "sales_document_versions"],
      ["legacy.settlement_units", "settlement_units"],
      [
        "legacy.settlement_unit_lines l JOIN legacy.settlement_unit_revisions r ON r.id = l.revision_id AND r.is_latest",
        "settlement_adjustment_lines",
      ],
      ["legacy.settlement_entries WHERE kind IN (0, 1)", "cash_entries"],
      ["legacy.settlement_entries WHERE kind = 2", "offsets"],
      ["legacy.settlement_entries WHERE kind = 3", "carryovers"],
      ["legacy.settlement_allocations", "cash_allocations"],
      ["legacy.settlement_refund_allocations", "cash_refund_allocations"],
      ["legacy.settlement_offset_generations", "offset_generations"],
      ["legacy.inventory_adjustments", "inventory_adjustments"],
      ["legacy.inventory_adjustment_auxiliaries", "inventory_adjustment_auxiliaries"],
      ["legacy.number_sequences", "number_sequences"],
      ["legacy.backup_history", "backup_history"],
    ];
    for (const [from, to] of pairs) {
      const r = await one<{ a: number; b: number }>(
        db,
        `SELECT (SELECT count(*) FROM ${from})::int AS a, (SELECT count(*) FROM ${to})::int AS b`,
      );
      expect({ to, n: r.b }).toEqual({ to, n: r.a });
      expect(r.a).toBeGreaterThan(0);
    }
  });
});

test("相殺の世代: 全部の世代に相殺の日付、メモは最新の世代だけ", async () => {
  await withRollback(async (db) => {
    await prepare(db);
    // 相殺の日付が created_at（12-15）から来ていないことを見るため、entry_date を作成日と別の日にする
    await q(db, `UPDATE legacy.settlement_entries SET entry_date = '2026-08-10' WHERE id = '${I.offset}'`);
    await copyAll(db);
    const rows = await q<{ generation: number; offset_date: string; memo: string | null }>(
      db,
      `SELECT generation, offset_date::text, memo FROM offset_generations WHERE offset_id = '${I.offset}' ORDER BY generation`,
    );
    expect([...rows]).toEqual([
      { generation: 1, offset_date: "2026-08-10", memo: null },
      { generation: 2, offset_date: "2026-08-10", memo: "旧メモ" },
    ]);
  });
});

test("重量清算の仕入の quantity = 0 は NULL、収穫の 0 は 0 のまま（Review Focus 1）", async () => {
  await withRollback(async (db) => {
    await prepare(db);
    // 収穫の 0 を残せることを見るため、新の数量 ≠ 0 の CHECK を外す（付けるかは precheck の info で決める）
    await q(db, `ALTER TABLE purchase_lines DROP CONSTRAINT purchase_lines_quantity_check`);
    await q(db, `UPDATE legacy.purchase_lines SET quantity = 0, line_amount = 0 WHERE id = '${I.harvestLine}'`);
    await copyAll(db);
    const rows = await q<{ id: string; quantity: string | null; line_amount: number | null }>(
      db,
      `SELECT id, quantity, line_amount FROM purchase_lines ORDER BY id`,
    );
    expect(rows.map((r) => ({ ...r }))).toEqual([
      { id: I.purchaseLine1, quantity: "10.0000", line_amount: 1000 },
      { id: I.purchaseLineUnconfirmed, quantity: null, line_amount: null },
      { id: I.harvestLine, quantity: "0.0000", line_amount: 0 },
    ]);
  });
});

test("取消の販売は voided_at に取消のリビジョンの時刻が入る（Review Focus 2）", async () => {
  await withRollback(async (db) => {
    await prepare(db);
    await copyAll(db);
    const r = await one<{ voided: boolean; same: boolean; version: number; live: boolean }>(
      db,
      `SELECT d.voided_at IS NOT NULL AS voided, d.voided_at = r.created_at AS same, d.version,
         (SELECT voided_at IS NULL FROM sales_documents WHERE id = '${I.sales}') AS live
       FROM sales_documents d JOIN legacy.sales_document_revisions r ON r.id = '${I.salesVoidRev2}'
       WHERE d.id = '${I.salesVoid}'`,
    );
    expect(r).toEqual({ voided: true, same: true, version: 2, live: true });
  });
});

test("apply_surcharge = false の販売明細は加算の 3 列が NULL", async () => {
  await withRollback(async (db) => {
    await prepare(db);
    await copyAll(db);
    const rows = await q(
      db,
      `SELECT id, surcharge_type_id, surcharge_name, surcharge_unit_price, line_amount FROM sales_lines WHERE document_id = '${I.sales}' ORDER BY line_no`,
    );
    expect(rows.map((r) => ({ ...r }))).toEqual([
      {
        id: I.salesLineSurcharge,
        surcharge_type_id: I.surchargeType,
        surcharge_name: "箱詰め",
        surcharge_unit_price: 30,
        line_amount: 690,
      },
      {
        id: I.salesLineNoSurcharge,
        surcharge_type_id: null,
        surcharge_name: null,
        surcharge_unit_price: null,
        line_amount: 600,
      },
    ]);
  });
});

test("充当日と作成時刻が -infinity の充当は入金 TX の日付と作成時刻になる", async () => {
  await withRollback(async (db) => {
    await prepare(db);
    await copyAll(db);
    const r = await one(
      db,
      `SELECT a.allocation_date::text AS d, a.created_at = e.created_at AS same, a.side, a.settlement_unit_id
       FROM cash_allocations a JOIN cash_entries e ON e.id = a.cash_entry_id WHERE a.id = '${I.allocationReceipt}'`,
    );
    expect({ ...r }).toEqual({ d: "2026-12-20", same: true, side: "receivable", settlement_unit_id: I.invoice });
  });
});

test("採番: last_value は旧と既存の番号の大きい方で、次の番号が既存と重ならない（Review Focus 5）", async () => {
  await withRollback(async (db) => {
    await prepare(db);
    await copyAll(db);
    const rows = await q<{ scope: string; last_value: number }>(
      db,
      `SELECT scope, last_value FROM number_sequences WHERE period = '202612' ORDER BY scope`,
    );
    expect(Object.fromEntries(rows.map((r) => [r.scope, r.last_value]))).toEqual({
      purchase: 1,
      harvest: 1,
      sales: 2,
      invoice: 3,
      payment: 1,
    });
    expect(await allocateSequence(db, "sales", "202612")).toBe(3);
  });
});

test("伝票の版: リビジョンの数だけ行があり、snapshot はヘッダ・明細・付帯の入れ子で format 1", async () => {
  await withRollback(async (db) => {
    await prepare(db);
    await copyAll(db);
    const rows = await q<{ id: string; version: number; change: string; snapshot: Record<string, unknown> }>(
      db,
      `SELECT id, version, change, snapshot FROM purchase_document_versions WHERE document_id = '${I.purchase}' ORDER BY version`,
    );
    expect(rows.map((r) => [r.id, r.version, r.change])).toEqual([
      [I.purchaseRev1, 1, "created"],
      [I.purchaseRev2, 2, "updated"],
    ]);
    expect(rows[1].snapshot).toEqual({
      format: 1,
      id: I.purchase,
      kind: "purchase",
      documentNumber: "P-202612-001",
      purchaseDate: "2026-12-01",
      deliveryDate: "2026-12-02",
      partnerId: I.partnerSupplier,
      roundingMethod: "floor",
      invoiceRegistrationConfirmed: true,
      memo: "メモ",
      internalMemo: "内部",
      settlementUnitId: I.payable,
      voidedAt: null,
      version: 2,
      lines: [
        {
          id: I.purchaseLine1,
          documentId: I.purchase,
          lineNo: 1,
          specId: I.specWeight,
          partnerId: I.partnerSupplier,
          grossQuantity: "12.0000",
          quantity: "10.0000",
          unitPrice: "100.0000",
          unitPriceTaxMode: "exclusive",
          taxCategoryId: I.taxReduced,
          lineAmount: 1000,
          memo: "明細メモ",
          internalMemo: null,
          auxiliaries: [
            {
              id: I.purchaseLine1Aux,
              lineId: I.purchaseLine1,
              auxiliaryQuantityTypeId: I.auxiliaryType,
              name: "コンテナ",
              unitName: "個",
              quantity: "5.0000",
            },
          ],
        },
        expect.objectContaining({ id: I.purchaseLineUnconfirmed, lineNo: 2, quantity: null, lineAmount: null }),
      ],
    });

    const sales = await q<{ change: string; snapshot: { voidedAt: string | null; lines: unknown[] } }>(
      db,
      `SELECT change, snapshot FROM sales_document_versions WHERE document_id = '${I.salesVoid}' ORDER BY version`,
    );
    expect(sales.map((r) => r.change)).toEqual(["created", "voided"]);
    expect(sales[1].snapshot.voidedAt).toBe("2026-12-06T00:00:00.000Z");
    expect(sales[1].snapshot.lines).toHaveLength(1);
  });
});

test("閾値: spec_id が NULL の閾値は items、ある閾値は specs に入る", async () => {
  await withRollback(async (db) => {
    await prepare(db);
    await copyAll(db);
    const items = await q(db, `SELECT id, stock_low, stock_max FROM items ORDER BY id`);
    const specs = await q(db, `SELECT id, stock_low, stock_max FROM specs ORDER BY id`);
    expect(items.map((r) => ({ ...r }))).toEqual([
      { id: I.itemWeight, stock_low: null, stock_max: null },
      { id: I.itemStandard, stock_low: "5.0000", stock_max: "50.0000" },
    ]);
    expect(specs.map((r) => ({ ...r }))).toEqual([
      { id: I.specWeight, stock_low: "10.0000", stock_max: "100.0000" },
      { id: I.specStandard, stock_low: null, stock_max: null },
    ]);
  });
});

const initialLines = (db: Db) =>
  q(
    db,
    `SELECT r.effective_from::text AS d, r.memo, l.spec_id, l.purchase_unit_price, l.sales_unit_price
     FROM price_revision_lines l JOIN price_revisions r ON r.id = l.revision_id ORDER BY l.spec_id`,
  );

test("単価: 旧の規格の単価が「当初」の改定（2000-01-01）の中身に入り、0 も値になる。例外単価は移さない", async () => {
  await withRollback(async (db) => {
    await prepare(db);
    await q(db, `UPDATE legacy.specs SET sales_unit_price = 0 WHERE id = '${I.specStandard}'`);
    await copyAll(db);
    expect((await initialLines(db)).map((r) => ({ ...r }))).toEqual([
      { d: "2000-01-01", memo: "当初", spec_id: I.specWeight, purchase_unit_price: 100, sales_unit_price: 150 },
      { d: "2000-01-01", memo: "当初", spec_id: I.specStandard, purchase_unit_price: 150, sales_unit_price: 0 },
    ]);
    expect((await one<{ n: number }>(db, `SELECT count(*)::int AS n FROM price_revisions`)).n).toBe(1);
  });
});

test("単価: 旧の伝票日が 2000-01-01 より前なら、当初はその日", async () => {
  await withRollback(async (db) => {
    await prepare(db);
    await q(db, `UPDATE legacy.purchase_document_revisions SET purchase_date = '1999-12-01' WHERE is_latest`);
    await copyAll(db);
    expect((await initialLines(db)).map((r) => r.d)).toEqual(["1999-12-01", "1999-12-01"]);
  });
});

test("調整項目の区分は規格の印字を OFF にして移す", async () => {
  await withRollback(async (db) => {
    await prepare(db);
    await q(
      db,
      `INSERT INTO legacy.item_categories (id, name, tracks_inventory, split_inventory_by_supplier, allows_surcharge,
         allows_auxiliary_quantity, uses_specs, default_tax_category_id, purchase_pricing_mode,
         requires_strict_inbound_quantity, is_suspended, allows_settlement_adjustment)
       VALUES ('00000000-0000-4000-8000-000000000299', '調整', false, false, false, false, false, '${I.taxStandard}', 0,
         false, false, true)`,
    );
    await copyMasters(db);
    const r = await one(
      db,
      `SELECT print_spec_on_documents AS p FROM item_categories WHERE id = '00000000-0000-4000-8000-000000000299'`,
    );
    expect(r.p).toBe(false);
  });
});

test("請求／支払: 今の状態は最新のリビジョンの値で、print_layout に印刷調整が入る", async () => {
  await withRollback(async (db) => {
    await prepare(db);
    await copyAll(db);
    const r = await one<Record<string, unknown> & { print_layout: { mergeGroups: unknown[]; lineSpecs: unknown[] } }>(
      db,
      `SELECT side, partner_id, seal_choice, delivery_status, cash_progress, needs_settlement, documents_total,
         adjustments_total, target_amount, version, print_layout,
         (SELECT count(*)::int FROM settlement_unit_versions) AS versions
       FROM settlement_units WHERE id = '${I.invoice}'`,
    );
    expect(r).toMatchObject({
      side: "receivable",
      partner_id: I.partnerCustomer,
      seal_choice: "square",
      delivery_status: "delivered",
      cash_progress: "partial",
      needs_settlement: false,
      documents_total: 1290,
      adjustments_total: -100,
      target_amount: 1009,
      version: 2,
      versions: 0,
    });
    expect(r.print_layout).toEqual({
      mergeGroups: [
        {
          id: I.invoiceMergeGroup,
          sortOrder: 0,
          displayDate: "2026-12-05",
          displayItemId: I.itemStandard,
          displayPartnerId: null,
          memo: "まとめ",
          showSpec: true,
          members: expect.arrayContaining([
            { documentId: I.sales, lineId: I.salesLineSurcharge, specId: I.specStandard, sourcePartnerId: null },
            { documentId: I.sales, lineId: I.salesLineNoSurcharge, specId: I.specStandard, sourcePartnerId: null },
          ]),
        },
      ],
      lineSpecs: [{ documentId: I.sales, lineId: I.salesLineSurcharge, showSpec: false }],
    });
  });
});

test("enum の範囲外は例外で止める", async () => {
  await withRollback(async (db) => {
    await prepare(db);
    await q(db, `UPDATE legacy.rounding_rules SET method = 9 WHERE id = '${I.roundingPayable}'`);
    await expect(copyMasters(db)).rejects.toMatchObject({
      cause: { message: expect.stringContaining("rounding_rules.method=9") },
    });
  });
});

test("fixed_at: 清算重量のある重量清算の明細と収穫は切替の時刻（1 つの値）、清算重量なしは NULL（設計 販売 3 §4.7）", async () => {
  await withRollback(async (db) => {
    await prepare(db);
    await copyAll(db);
    const rows = await q<{ id: string; fixed: boolean }>(
      db,
      `SELECT id, fixed_at IS NOT NULL AS fixed FROM purchase_lines ORDER BY id`,
    );
    expect(rows.map((r) => ({ ...r }))).toEqual([
      { id: I.purchaseLine1, fixed: true },
      { id: I.purchaseLineUnconfirmed, fixed: false },
      { id: I.harvestLine, fixed: true },
    ]);
    const distinct = await one<{ n: number }>(db, `SELECT count(DISTINCT fixed_at)::int AS n FROM purchase_lines`);
    expect(distinct.n).toBe(1);
  });
});

test("fixed_at: 標準の区分の明細は NULL", async () => {
  await withRollback(async (db) => {
    await prepare(db);
    await q(db, `UPDATE legacy.purchase_lines SET spec_id = '${I.specStandard}' WHERE id = '${I.purchaseLine1}'`);
    await copyAll(db);
    const r = await one<{ fixed_at: string | null }>(
      db,
      `SELECT fixed_at FROM purchase_lines WHERE id = '${I.purchaseLine1}'`,
    );
    expect(r.fixed_at).toBeNull();
  });
});
