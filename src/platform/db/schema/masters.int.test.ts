// 責務: マスタの制約・監査トリガー・権限を実 Postgres で確かめる（ロールバックで後片付け）
import { sql } from "drizzle-orm";
import { expect, test } from "vitest";

import { withRollback } from "@/testing/with-rollback";

import type { Db } from "../client";

/** 失敗するはずの文を savepoint の中で流し、違反した制約の名前（無ければメッセージ）を返す */
async function violated(db: Db, run: (tx: Db) => Promise<unknown>): Promise<string> {
  try {
    await db.transaction(async (tx) => {
      await run(tx);
    });
  } catch (e) {
    const cause = (e as { cause?: { constraint_name?: string; message?: string } }).cause;
    return cause?.constraint_name ?? cause?.message ?? String(e);
  }
  return "(成功した)";
}

const partner = (db: Db, cols: string, vals: string) =>
  db.execute(sql.raw(`insert into partners (name, ${cols}) values ('t', ${vals})`));

test("partners: 役割が全部 OFF は拒む", async () => {
  await withRollback(async (db) => {
    expect(await violated(db, (tx) => partner(tx, "is_supplier", "false"))).toBe("partners_role_check");
  });
});

test("partners: 登録ありで番号が T123 は拒む", async () => {
  await withRollback(async (db) => {
    const r = await violated(db, (tx) =>
      partner(
        tx,
        "is_supplier, has_invoice_registration, invoice_registration_number, invoice_effective_from",
        "true, true, 'T123', '2023-10-01'",
      ),
    );
    expect(r).toBe("partners_invoice_registration_check");
  });
});

test("partners: 自社は 1 行だけ", async () => {
  await withRollback(async (db) => {
    // 自社は種まきで入っている
    expect(await violated(db, (tx) => partner(tx, "is_system_company", "true"))).toBe("partners_is_system_company_key");
  });
});

test("items: 閾値は low <= max で、片方だけ NULL は拒む", async () => {
  await withRollback(async (db) => {
    await db.execute(sql`insert into tax_categories (id, name) values ('00000000-0000-0000-0000-0000000000a1', 't')`);
    await db.execute(
      sql`insert into item_categories (id, name, default_tax_category_id) values ('00000000-0000-0000-0000-0000000000a2', 't', '00000000-0000-0000-0000-0000000000a1')`,
    );
    await db.execute(sql`insert into units (id, name) values ('00000000-0000-0000-0000-0000000000a3', 't')`);
    const item = (low: string, max: string) =>
      sql.raw(
        `insert into items (category_id, name, unit_id, stock_low, stock_max) values ('00000000-0000-0000-0000-0000000000a2', 't', '00000000-0000-0000-0000-0000000000a3', ${low}, ${max})`,
      );
    expect(await violated(db, (tx) => tx.execute(item("10", "5")))).toBe("items_stock_threshold_check");
    expect(await violated(db, (tx) => tx.execute(item("1", "null")))).toBe("items_stock_threshold_check");
  });
});

test("item_categories: 仕入先で分けるのに在庫管理 OFF は拒む", async () => {
  await withRollback(async (db) => {
    await db.execute(sql`insert into tax_categories (id, name) values ('00000000-0000-0000-0000-0000000000a1', 't')`);
    const r = await violated(db, (tx) =>
      tx.execute(
        sql`insert into item_categories (name, default_tax_category_id, split_inventory_by_supplier, tracks_inventory) values ('t', '00000000-0000-0000-0000-0000000000a1', true, false)`,
      ),
    );
    expect(r).toBe("item_categories_split_inventory_check");
  });
});

test("company_profile: 2 行目は拒む", async () => {
  await withRollback(async (db) => {
    await db.execute(sql`insert into company_profile (organization_name) values ('a')`);
    expect(
      await violated(db, (tx) => tx.execute(sql`insert into company_profile (organization_name) values ('b')`)),
    ).toBe("company_profile_pkey");
  });
});

test("監査: INSERT で created_by、UPDATE で updated_at と updated_by が入る", async () => {
  await withRollback(async (db) => {
    const uid = "11111111-1111-1111-1111-111111111111";
    await db.execute(sql`select set_config('app.user_id', ${uid}, true)`);
    await db.execute(sql`insert into units (id, name) values ('00000000-0000-0000-0000-0000000000b1', 'u')`);
    const [a] = await db.execute<{ created_by: string; updated_by: string | null; updated_at: Date }>(
      sql`select created_by, updated_by, updated_at from units where id = '00000000-0000-0000-0000-0000000000b1'`,
    );
    expect(a.created_by).toBe(uid);
    expect(a.updated_by).toBeNull();
    // 同じトランザクション内は now() が同じなので、過去にしてから UPDATE で進むことを見る
    await db.execute(sql`update units set updated_at = '2000-01-01' where id = '00000000-0000-0000-0000-0000000000b1'`);
    await db.execute(sql`update units set memo = 'x' where id = '00000000-0000-0000-0000-0000000000b1'`);
    const [b] = await db.execute<{ updated_by: string; updated_at: Date }>(
      sql`select updated_by, updated_at from units where id = '00000000-0000-0000-0000-0000000000b1'`,
    );
    expect(b.updated_by).toBe(uid);
    expect(new Date(b.updated_at).getFullYear()).toBeGreaterThan(2000);
  });
});

test("権限: anon は partners を読めない", async () => {
  await withRollback(async (db) => {
    const r = await violated(db, async (tx) => {
      await tx.execute(sql`set local role anon`);
      await tx.execute(sql`select * from partners`);
    });
    expect(r).toMatch(/permission denied/);
  });
});

const TAX = "00000000-0000-0000-0000-0000000000a1";
test("item_categories: 調整項目で在庫管理や規格の印字が ON は拒む", async () => {
  await withRollback(async (db) => {
    await db.execute(sql`insert into tax_categories (id, name) values (${TAX}, 't')`);
    const ok = await violated(db, (tx) =>
      tx.execute(
        sql`insert into item_categories (name, default_tax_category_id, allows_settlement_adjustment) values ('ok', ${TAX}, true)`,
      ),
    );
    expect(ok).toBe("(成功した)");
    for (const col of ["tracks_inventory", "print_spec_on_documents", "uses_specs"]) {
      const r = await violated(db, (tx) =>
        tx.execute(
          sql.raw(
            `insert into item_categories (name, default_tax_category_id, allows_settlement_adjustment, ${col}) values ('${col}', '${TAX}', true, true)`,
          ),
        ),
      );
      expect(r).toBe("item_categories_settlement_adjustment_check");
    }
  });
});

test("item_categories: 入庫厳密は在庫管理 ON かつ重量清算でなければ拒む", async () => {
  await withRollback(async (db) => {
    await db.execute(sql`insert into tax_categories (id, name) values (${TAX}, 't')`);
    const r = await violated(db, (tx) =>
      tx.execute(
        sql`insert into item_categories (name, default_tax_category_id, requires_strict_inbound_quantity, tracks_inventory) values ('t', ${TAX}, true, true)`,
      ),
    );
    expect(r).toBe("item_categories_strict_inbound_check");
  });
});

test("partners: 登録ありで番号が NULL は拒む", async () => {
  await withRollback(async (db) => {
    const r = await violated(db, (tx) =>
      partner(tx, "is_supplier, has_invoice_registration, invoice_effective_from", "true, true, '2023-10-01'"),
    );
    expect(r).toBe("partners_invoice_registration_check");
  });
});

/** 規格を 1 件作る（品目・区分・単位・税区分も） */
async function makeSpec(db: Db) {
  await db.execute(sql`insert into tax_categories (id, name) values (${TAX}, 't')`);
  await db.execute(
    sql`insert into item_categories (id, name, default_tax_category_id) values ('00000000-0000-0000-0000-0000000000a2', 't', ${TAX})`,
  );
  await db.execute(sql`insert into units (id, name) values ('00000000-0000-0000-0000-0000000000a3', 't')`);
  await db.execute(
    sql`insert into items (id, category_id, name, unit_id) values ('00000000-0000-0000-0000-0000000000a4', '00000000-0000-0000-0000-0000000000a2', 't', '00000000-0000-0000-0000-0000000000a3')`,
  );
  const [s] = await db.execute<{ id: string }>(
    sql`insert into specs (item_id, name) values ('00000000-0000-0000-0000-0000000000a4', 's') returning id`,
  );
  return s.id;
}

test("price_revisions: 同じ日付の改定は拒む", async () => {
  await withRollback(async (db) => {
    await db.execute(sql`insert into price_revisions (effective_from) values ('2026-04-01')`);
    const r = await violated(db, (tx) =>
      tx.execute(sql`insert into price_revisions (effective_from) values ('2026-04-01')`),
    );
    expect(r).toBe("price_revisions_effective_from_key");
  });
});

test("price_revision_lines: 2 つとも NULL・負の単価・同じ規格の重複は拒む", async () => {
  await withRollback(async (db) => {
    const spec = await makeSpec(db);
    const [rev] = await db.execute<{ id: string }>(
      sql`insert into price_revisions (effective_from) values ('2026-04-01') returning id`,
    );
    const add = (tx: Db, p: string, q: string) =>
      tx.execute(
        sql.raw(
          `insert into price_revision_lines (revision_id, spec_id, purchase_unit_price, sales_unit_price) values ('${rev.id}', '${spec}', ${p}, ${q})`,
        ),
      );
    expect(await violated(db, (tx) => add(tx, "null", "null"))).toBe("price_revision_lines_not_empty");
    expect(await violated(db, (tx) => add(tx, "-1", "1"))).toBe("price_revision_lines_price_check");
    expect(await violated(db, (tx) => add(tx, "1", "-1"))).toBe("price_revision_lines_price_check");
    await add(db, "0", "null");
    expect(await violated(db, (tx) => add(tx, "1", "1"))).toBe("price_revision_lines_revision_id_spec_id_key");
  });
});

test("backup_history: created_by が app.user_id から入る", async () => {
  await withRollback(async (db) => {
    const uid = "22222222-2222-2222-2222-222222222222";
    await db.execute(sql`select set_config('app.user_id', ${uid}, true)`);
    const [row] = await db.execute<{ created_by: string }>(
      sql`insert into backup_history (started_at, status, schema_version) values (now(), 'succeeded', '1') returning created_by`,
    );
    expect(row.created_by).toBe(uid);
  });
});

test("guard_append_only() が存在する（トリガーは Task 4 で付ける）", async () => {
  await withRollback(async (db) => {
    const rows = await db.execute(sql`select 1 from pg_proc where proname = 'guard_append_only'`);
    expect(rows.length).toBe(1);
  });
});
