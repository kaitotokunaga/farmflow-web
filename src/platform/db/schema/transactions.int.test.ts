// 責務: 伝票・請求支払・在庫・採番の制約と、追記だけのトリガーを実 Postgres で確かめる（ロールバックで後片付け）
import { sql } from "drizzle-orm";
import { expect, test } from "vitest";
import { z } from "zod";

import { handleAction } from "@/platform/action-result";

import { violated } from "@/testing/violated";
import { withRollback } from "@/testing/with-rollback";

import type { Db } from "../client";

// 種まきの行
const SPEC = "77777777-7777-7777-7777-777777777701";
const TAX = "12121212-1212-1212-1212-121212121203";
const P1 = "00000000-0000-0000-0000-0000000000b1";
const P2 = "00000000-0000-0000-0000-0000000000b2";
const D1 = "00000000-0000-0000-0000-0000000000d1";

const run = (db: Db, q: string) => db.execute(sql.raw(q));

async function base(db: Db) {
  await run(
    db,
    `insert into partners (id, name, is_supplier, is_customer) values ('${P1}', 'a', true, true), ('${P2}', 'b', true, true)`,
  );
}
const purchase = (id: string, kind = "purchase", extra = "") =>
  `insert into purchase_documents (id, kind, document_number, purchase_date, rounding_method ${extra ? ", settlement_unit_id" : ""}) values ('${id}', '${kind}', 'P-${id}', '2026-12-01', 'floor' ${extra ? `, '${extra}'` : ""})`;
const line = (docId: string, qty: string, amount: string) =>
  `insert into purchase_lines (document_id, line_no, spec_id, partner_id, quantity, unit_price, unit_price_tax_mode, tax_category_id, line_amount) values ('${docId}', 1, '${SPEC}', '${P1}', ${qty}, 100, 'exclusive', '${TAX}', ${amount})`;
const unit = (id: string, side: string, partner: string, due: string, issue = "2026-12-01") =>
  `insert into settlement_units (id, side, unit_number, partner_id, name, issue_date, transfer_due_date) values ('${id}', '${side}', 'U-${id}', '${partner}', 'n', '${issue}', ${due})`;
const U_R = "00000000-0000-0000-0000-0000000000e1";
const U_R2 = "00000000-0000-0000-0000-0000000000e2";
const U_P = "00000000-0000-0000-0000-0000000000e3";
const E_R = "00000000-0000-0000-0000-0000000000f1";
const cash = (id: string, side: string, amount = 100) =>
  `insert into cash_entries (id, side, partner_id, entry_date, amount) values ('${id}', '${side}', '${P1}', '2026-12-01', ${amount})`;

test("purchase_lines: 数量が NULL なのに金額がある行は拒む", async () => {
  await withRollback(async (db) => {
    await base(db);
    await run(db, purchase(D1));
    expect(await violated(db, (tx) => run(tx, line(D1, "NULL", "100")))).toBe("purchase_lines_line_amount_check");
    await run(db, line(D1, "NULL", "NULL"));
  });
});

test("purchase_documents: 収穫に所属する支払は拒む", async () => {
  await withRollback(async (db) => {
    await base(db);
    await run(db, unit(U_P, "payable", P1, "NULL"));
    expect(await violated(db, (tx) => run(tx, purchase(D1, "harvest", U_P)))).toBe(
      "purchase_documents_harvest_settlement_check",
    );
    await run(db, purchase(D1, "purchase", U_P));
  });
});

test("cash_allocations: 入金を支払に充当するのは拒む", async () => {
  await withRollback(async (db) => {
    await base(db);
    await run(db, unit(U_P, "payable", P1, "NULL"));
    await run(db, cash(E_R, "receivable"));
    const alloc = (side: string) =>
      `insert into cash_allocations (side, cash_entry_id, settlement_unit_id, amount, allocation_date) values ('${side}', '${E_R}', '${U_P}', 10, '2026-12-01')`;
    expect(await violated(db, (tx) => run(tx, alloc("receivable")))).toBe(
      "cash_allocations_settlement_unit_id_side_fkey",
    );
    expect(await violated(db, (tx) => run(tx, alloc("payable")))).toBe("cash_allocations_cash_entry_id_side_fkey");
  });
});

test("cash_entries: 金額の UPDATE と DELETE は拒み、取消（false → true）だけ通る", async () => {
  await withRollback(async (db) => {
    await base(db);
    await run(db, cash(E_R, "receivable"));
    expect(await violated(db, (tx) => run(tx, `update cash_entries set amount = 200 where id = '${E_R}'`))).toMatch(
      /append-only/,
    );
    expect(await violated(db, (tx) => run(tx, `delete from cash_entries where id = '${E_R}'`))).toMatch(/append-only/);
    await run(db, `update cash_entries set cancelled = true, cancelled_at = now() where id = '${E_R}'`);
    expect(
      await violated(db, (tx) => run(tx, `update cash_entries set cancelled = false where id = '${E_R}'`)),
    ).toMatch(/append-only/);
    // 取消と同時に金額を変えるのも拒む
    await run(db, cash("00000000-0000-0000-0000-0000000000f2", "receivable"));
    expect(
      await violated(db, (tx) =>
        run(
          tx,
          `update cash_entries set cancelled = true, amount = 1 where id = '00000000-0000-0000-0000-0000000000f2'`,
        ),
      ),
    ).toMatch(/append-only/);
  });
});

test("追記だけの表（cancelled 列なし）: 版と世代は UPDATE も DELETE も拒む", async () => {
  await withRollback(async (db) => {
    await base(db);
    await run(db, purchase(D1));
    await run(
      db,
      `insert into purchase_document_versions (document_id, version, change, snapshot) values ('${D1}', 1, 'created', '{}')`,
    );
    expect(await violated(db, (tx) => run(tx, `update purchase_document_versions set change = 'updated'`))).toMatch(
      /append-only/,
    );
    expect(await violated(db, (tx) => run(tx, `delete from purchase_document_versions`))).toMatch(/append-only/);

    await run(db, unit(U_R, "receivable", P1, "'2026-12-31'"));
    await run(db, unit(U_P, "payable", P1, "NULL"));
    await run(
      db,
      `insert into offsets (id, partner_id, receivable_unit_id, payable_unit_id, offset_date) values ('00000000-0000-0000-0000-0000000000a9', '${P1}', '${U_R}', '${U_P}', '2026-12-01')`,
    );
    await run(
      db,
      `insert into offset_generations (offset_id, generation, amount, offset_date) values ('00000000-0000-0000-0000-0000000000a9', 1, 5, '2026-12-01')`,
    );
    expect(await violated(db, (tx) => run(tx, `update offset_generations set amount = 6`))).toMatch(/append-only/);
    expect(await violated(db, (tx) => run(tx, `delete from offset_generations`))).toMatch(/append-only/);
  });
});

test("settlement_units: 請求の振込期日は必須で、発行日以降。支払は NULL", async () => {
  await withRollback(async (db) => {
    await base(db);
    expect(await violated(db, (tx) => run(tx, unit(U_R, "receivable", P1, "NULL")))).toBe(
      "settlement_units_transfer_due_date_check",
    );
    expect(await violated(db, (tx) => run(tx, unit(U_R, "receivable", P1, "'2026-11-30'")))).toBe(
      "settlement_units_transfer_due_date_check",
    );
    expect(await violated(db, (tx) => run(tx, unit(U_P, "payable", P1, "'2026-12-31'")))).toBe(
      "settlement_units_transfer_due_date_check",
    );
    await run(db, unit(U_R, "receivable", P1, "'2026-12-01'"));
  });
});

test("carryovers: from と to が同じは拒む", async () => {
  await withRollback(async (db) => {
    await base(db);
    await run(db, unit(U_R, "receivable", P1, "'2026-12-31'"));
    await run(db, unit(U_R2, "receivable", P1, "'2026-12-31'"));
    const co = (from: string, to: string) =>
      `insert into carryovers (partner_id, side, from_unit_id, to_unit_id, amount, carryover_date) values ('${P1}', 'receivable', '${from}', '${to}', 10, '2026-12-01')`;
    expect(await violated(db, (tx) => run(tx, co(U_R, U_R)))).toBe("carryovers_units_check");
    await run(db, co(U_R, U_R2));
  });
});

test("inventory_adjustments: delta は after - before", async () => {
  await withRollback(async (db) => {
    const adj = (delta: string) =>
      `insert into inventory_adjustments (spec_id, reason, quantity_before, quantity_after, quantity_delta, occurred_at) values ('${SPEC}', 'stocktake', 10, 7, ${delta}, now())`;
    expect(await violated(db, (tx) => run(tx, adj("-2")))).toBe("inventory_adjustments_delta_check");
    await run(db, adj("-3"));
  });
});

test("number_sequences: period は 6 桁（2026-1 は拒む）", async () => {
  await withRollback(async (db) => {
    const seq = (p: string) =>
      `insert into number_sequences (scope, period, last_value) values ('purchase', '${p}', 1)`;
    expect(await violated(db, (tx) => run(tx, seq("2026-1")))).toBe("number_sequences_period_check");
    await run(db, seq("202612"));
  });
});

test("監査: 根は updated_by、追記の表は created_by が入る", async () => {
  await withRollback(async (db) => {
    await base(db);
    const uid = "00000000-0000-0000-0000-0000000000c1";
    await run(db, `select set_config('app.user_id', '${uid}', true)`);
    await run(db, purchase(D1));
    await run(db, cash(E_R, "receivable"));
    const r = await db.execute<{ a: string; b: string }>(
      sql.raw(
        `select (select created_by from purchase_documents where id = '${D1}') a, (select created_by from cash_entries where id = '${E_R}') b`,
      ),
    );
    expect([r[0].a, r[0].b]).toEqual([uid, uid]);
  });
});

const offsetRow = (id: string, r: string, p: string) =>
  `insert into offsets (id, partner_id, receivable_unit_id, payable_unit_id, offset_date) values ('${id}', '${P1}', '${r}', '${p}', '2026-12-01')`;
const O1 = "00000000-0000-0000-0000-0000000000a1";
const O2 = "00000000-0000-0000-0000-0000000000a2";
const cancelRow = (t: string, id: string) =>
  `update ${t} set cancelled = true, cancelled_at = now() where id = '${id}'`;

test("offsets: 取り消していない相殺は (請求, 支払) の組ごとに 1 本。取消マークの後は入る", async () => {
  await withRollback(async (db) => {
    await base(db);
    await run(db, unit(U_R, "receivable", P1, "'2026-12-31'"));
    await run(db, unit(U_P, "payable", P1, "NULL"));
    await run(db, offsetRow(O1, U_R, U_P));
    expect(await violated(db, (tx) => run(tx, offsetRow(O2, U_R, U_P)))).toBe("offsets_live_pair_key");
    await run(db, cancelRow("offsets", O1));
    await run(db, offsetRow(O2, U_R, U_P));
  });
});

test("carryovers: 取り消していない繰越は元ごとに 1 本。取消マークの後は入る", async () => {
  await withRollback(async (db) => {
    await base(db);
    await run(db, unit(U_R, "receivable", P1, "'2026-12-31'"));
    await run(db, unit(U_R2, "receivable", P1, "'2026-12-31'"));
    const co = (id: string) =>
      `insert into carryovers (id, partner_id, side, from_unit_id, to_unit_id, amount, carryover_date) values ('${id}', '${P1}', 'receivable', '${U_R}', '${U_R2}', 100, '2026-12-01')`;
    await run(db, co(O1));
    expect(await violated(db, (tx) => run(tx, co(O2)))).toBe("carryovers_live_from_key");
    await run(db, cancelRow("carryovers", O1));
    await run(db, co(O2));
  });
});

test("handleAction: 相殺の部分一意の違反は conflict で返る", async () => {
  await withRollback(async (db) => {
    await base(db);
    await run(db, unit(U_R, "receivable", P1, "'2026-12-31'"));
    await run(db, unit(U_P, "payable", P1, "NULL"));
    await run(db, offsetRow(O1, U_R, U_P));
    const r = await handleAction(z.object({}), {}, () => db.transaction((tx) => run(tx, offsetRow(O2, U_R, U_P))));
    expect(r).toMatchObject({ ok: false, error: { code: "conflict" } });
  });
});
