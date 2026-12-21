// 責務: 集計ビュー（設計 §5）の式が旧 MV と同じ結果を返すかを、最小のデータで確かめる（ロールバックで後片付け）
import { eq, inArray, sql } from "drizzle-orm";
import { expect, test } from "vitest";

import { withRollback } from "@/testing/with-rollback";

import type { Db } from "../client";
import {
  cashEntryBalances,
  documentDailyTotals,
  inventoryBalanceAuxiliaries,
  inventoryBalances,
  inventoryMovementAuxiliaries,
  inventoryMovements,
  offsetAmounts,
  partnerActivitySummaries,
} from "./views";

// 種まきの行
const TAX = "12121212-1212-1212-1212-121212121203";
const UNIT = "11111111-1111-1111-1111-111111111116";
const SELF = "00000000-0000-0000-0000-000000000001";

// このテストの行
const PA = "00000000-0000-0000-0000-00000000a001";
const PB = "00000000-0000-0000-0000-00000000a002";
const PS = "00000000-0000-0000-0000-00000000a003"; // 利用停止
const C_SPLIT = "00000000-0000-0000-0000-00000000c001";
const C_NOSPLIT = "00000000-0000-0000-0000-00000000c002";
const C_OFF = "00000000-0000-0000-0000-00000000c003";
const S_SPLIT = "00000000-0000-0000-0000-00000000e001";
const S_NOSPLIT = "00000000-0000-0000-0000-00000000e002";
const S_OFF = "00000000-0000-0000-0000-00000000e003";
const C_WEIGHT = "00000000-0000-0000-0000-00000000c004";
const S_WEIGHT = "00000000-0000-0000-0000-00000000e004";
const AUX = "00000000-0000-0000-0000-00000000f001";

const run = (db: Db, q: string) => db.execute(sql.raw(q));
const v = (x: string | null) => (x === null ? "NULL" : `'${x}'`);
let seq = 0;
const nextId = () => `00000000-0000-0000-0000-${(++seq).toString(16).padStart(12, "0")}`;

async function masters(db: Db) {
  await run(
    db,
    `insert into partners (id, name, is_supplier, is_customer, is_suspended) values
      ('${PA}', 'a', true, true, false), ('${PB}', 'b', true, true, false), ('${PS}', 's', true, true, true)`,
  );
  const cats: [string, boolean, boolean][] = [
    [C_SPLIT, true, true],
    [C_NOSPLIT, true, false],
    [C_OFF, false, false],
    [C_WEIGHT, true, false],
  ];
  for (const [id, tracks, split] of cats) {
    await run(
      db,
      `insert into item_categories (id, name, default_tax_category_id, pricing_mode, tracks_inventory, split_inventory_by_supplier, allows_auxiliary_quantity)
       values ('${id}', 'c-${id}', '${TAX}', '${id === C_WEIGHT ? "weight_settlement" : "standard"}', ${tracks}, ${split}, true)`,
    );
  }
  for (const [spec, cat] of [
    [S_SPLIT, C_SPLIT],
    [S_NOSPLIT, C_NOSPLIT],
    [S_OFF, C_OFF],
    [S_WEIGHT, C_WEIGHT],
  ]) {
    await run(
      db,
      `insert into items (id, category_id, name, unit_id) values ('${spec}', '${cat}', 'i-${spec}', '${UNIT}')`,
    );
    await run(db, `insert into specs (id, item_id, name, is_base) values ('${spec}', '${spec}', '__BASE__', true)`);
  }
  await run(
    db,
    `insert into auxiliary_quantity_types (id, item_category_id, name, unit_id) values ('${AUX}', '${C_SPLIT}', 'コンテナ', '${UNIT}')`,
  );
}

type Line = {
  spec: string;
  partner: string | null;
  qty: string | null;
  amount?: number;
  mode?: string;
  id?: string;
  /** 総重量（重量清算の仕入） */
  gross?: string;
  /** 確定済み */
  fixed?: boolean;
};

async function purchase(
  db: Db,
  o: { kind?: string; partner: string | null; date?: string; unit?: string; voided?: boolean },
  lines: Line[],
) {
  const id = nextId();
  await run(
    db,
    `insert into purchase_documents (id, kind, document_number, purchase_date, partner_id, rounding_method, settlement_unit_id, voided_at)
     values ('${id}', '${o.kind ?? "purchase"}', 'P-${id}', '${o.date ?? "2026-12-01"}', ${v(o.partner)}, 'floor', ${v(o.unit ?? null)}, ${o.voided ? "now()" : "NULL"})`,
  );
  let no = 0;
  for (const l of lines) {
    const amount = l.qty === null ? "NULL" : (l.amount ?? 0);
    await run(
      db,
      `insert into purchase_lines (id, document_id, line_no, spec_id, partner_id, gross_quantity, quantity, unit_price, unit_price_tax_mode, tax_category_id, line_amount, fixed_at)
       values ('${l.id ?? nextId()}', '${id}', ${++no}, '${l.spec}', '${l.partner}', ${l.gross ?? "NULL"}, ${l.qty ?? "NULL"}, 100, '${l.mode ?? "exclusive"}', '${TAX}', ${amount}, ${l.fixed ? "now()" : "NULL"})`,
    );
  }
  return id;
}

async function sales(db: Db, o: { customer: string; date?: string; unit?: string; voided?: boolean }, lines: Line[]) {
  const id = nextId();
  await run(
    db,
    `insert into sales_documents (id, document_number, sales_date, customer_id, rounding_method, settlement_unit_id, voided_at)
     values ('${id}', 'S-${id}', '${o.date ?? "2026-12-01"}', '${o.customer}', 'floor', ${v(o.unit ?? null)}, ${o.voided ? "now()" : "NULL"})`,
  );
  let no = 0;
  for (const l of lines) {
    await run(
      db,
      `insert into sales_lines (id, document_id, line_no, spec_id, source_partner_id, quantity, unit_price, unit_price_tax_mode, tax_category_id, line_amount)
       values ('${l.id ?? nextId()}', '${id}', ${++no}, '${l.spec}', ${v(l.partner)}, ${l.qty}, 100, '${l.mode ?? "exclusive"}', '${TAX}', ${l.amount ?? 0})`,
    );
  }
  return id;
}

async function adjust(
  db: Db,
  spec: string,
  partner: string | null,
  delta: number,
  o: { before?: number; reason?: string; occurredAt?: string } = {},
) {
  const id = nextId();
  const before = o.before ?? 0;
  await run(
    db,
    `insert into inventory_adjustments (id, spec_id, partner_id, reason, quantity_before, quantity_after, quantity_delta, occurred_at)
     values ('${id}', '${spec}', ${v(partner)}, '${o.reason ?? "stocktake"}', ${before}, ${before + delta}, ${delta}, ${o.occurredAt ? `'${o.occurredAt}'` : "now()"})`,
  );
  return id;
}

async function unit(db: Db, side: "receivable" | "payable", partner: string, target: number, allocated = 0) {
  const id = nextId();
  await run(
    db,
    `insert into settlement_units (id, side, unit_number, partner_id, name, issue_date, transfer_due_date, target_amount, allocated_total)
     values ('${id}', '${side}', 'U-${id}', '${partner}', 'n', '2026-12-01', ${side === "receivable" ? "'2026-12-31'" : "NULL"}, ${target}, ${allocated})`,
  );
  return id;
}

async function cash(db: Db, side: string, partner: string, amount: number, cancelled = false) {
  const id = nextId();
  await run(
    db,
    `insert into cash_entries (id, side, partner_id, entry_date, amount, cancelled) values ('${id}', '${side}', '${partner}', '2026-12-01', ${amount}, ${cancelled})`,
  );
  return id;
}

const allocate = (db: Db, side: string, entry: string, unitId: string, amount: number) =>
  run(
    db,
    `insert into cash_allocations (side, cash_entry_id, settlement_unit_id, amount, allocation_date) values ('${side}', '${entry}', '${unitId}', ${amount}, '2026-12-01')`,
  );
const refund = (db: Db, side: string, source: string, refundEntry: string, amount: number) =>
  run(
    db,
    `insert into cash_refund_allocations (side, source_entry_id, refund_entry_id, amount) values ('${side}', '${source}', '${refundEntry}', ${amount})`,
  );

const byKey = <T extends { specId: string; partnerId: string | null }>(rows: T[]) =>
  Object.fromEntries(rows.map((r) => [`${r.specId}/${r.partnerId}`, r]));

test("inventory_balances: 仕入先で分けない区分は NULL の 1 行、分ける区分は仕入先ごと。取消と在庫管理 OFF は数えない", async () => {
  await withRollback(async (db) => {
    await masters(db);
    await purchase(db, { partner: PA }, [
      { spec: S_NOSPLIT, partner: PA, qty: "10" },
      { spec: S_NOSPLIT, partner: PB, qty: "5" },
      { spec: S_SPLIT, partner: PA, qty: "7" },
      { spec: S_SPLIT, partner: PB, qty: "3" },
      { spec: S_OFF, partner: PA, qty: "4" },
    ]);
    await purchase(db, { kind: "harvest", partner: SELF }, [
      { spec: S_SPLIT, partner: SELF, qty: "2" },
      { spec: S_NOSPLIT, partner: SELF, qty: "1" },
    ]);
    await purchase(db, { partner: PA, voided: true }, [{ spec: S_NOSPLIT, partner: PA, qty: "100" }]);
    await sales(db, { customer: PB }, [
      { spec: S_SPLIT, partner: PA, qty: "1" },
      { spec: S_NOSPLIT, partner: PA, qty: "2" },
    ]);
    await sales(db, { customer: PB, voided: true }, [{ spec: S_NOSPLIT, partner: PA, qty: "50" }]);
    await adjust(db, S_SPLIT, PB, 1);
    await adjust(db, S_NOSPLIT, null, -1);

    const rows = await db
      .select()
      .from(inventoryBalances)
      .where(inArray(inventoryBalances.specId, [S_SPLIT, S_NOSPLIT, S_OFF]));
    const got = Object.fromEntries(Object.entries(byKey(rows)).map(([k, r]) => [k, Number(r.quantity)]));
    expect(got).toEqual({
      [`${S_NOSPLIT}/null`]: 13,
      [`${S_SPLIT}/${PA}`]: 6,
      [`${S_SPLIT}/${PB}`]: 4,
      [`${S_SPLIT}/${SELF}`]: 2,
    });
  });
});

async function allocate1(db: Db, salesLine: string, purchaseLine: string, q: number) {
  await run(
    db,
    `insert into sales_line_allocations (sales_line_id, purchase_line_id, quantity, sort_order) values ('${salesLine}', '${purchaseLine}', ${q}, 0)`,
  );
}

const weightStock = async (db: Db) =>
  Number((await db.select().from(inventoryBalances).where(eq(inventoryBalances.specId, S_WEIGHT)))[0]?.quantity ?? 0);

test("inventory_balances: 重量清算の明細は確定するまで総重量で数え、確定したら 0。清算重量は在庫に関係しない", async () => {
  await withRollback(async (db) => {
    await masters(db);
    const L = nextId();
    await purchase(db, { partner: PA }, [{ spec: S_WEIGHT, partner: PA, gross: "500", qty: null, id: L }]);
    expect(await weightStock(db)).toBe(500);
    await run(db, `update purchase_lines set quantity = 480, line_amount = 0 where id = '${L}'`);
    expect(await weightStock(db)).toBe(500);
    await run(db, `update purchase_lines set fixed_at = now() where id = '${L}'`);
    expect(await weightStock(db)).toBe(0);
  });
});

test("inventory_balances: 紐づけた販売は未確定の明細から引き、確定したら引かない。紐づけない販売は重量清算の区分では引かず、標準では引く", async () => {
  await withRollback(async (db) => {
    await masters(db);
    const [L, SL, SL2, SL3] = [nextId(), nextId(), nextId(), nextId()];
    await purchase(db, { partner: PA }, [{ spec: S_WEIGHT, partner: PA, gross: "500", qty: null, id: L }]);
    await sales(db, { customer: PB }, [{ spec: S_WEIGHT, partner: PA, qty: "300", id: SL }]);
    await allocate1(db, SL, L, 300);
    expect(await weightStock(db)).toBe(200);
    await sales(db, { customer: PB }, [{ spec: S_WEIGHT, partner: PA, qty: "100", id: SL2 }]);
    expect(await weightStock(db)).toBe(200);
    await run(db, `update purchase_lines set fixed_at = now() where id = '${L}'`);
    expect(await weightStock(db)).toBe(0);

    await purchase(db, { partner: PA }, [{ spec: S_NOSPLIT, partner: PA, qty: "10" }]);
    await sales(db, { customer: PB }, [{ spec: S_NOSPLIT, partner: PA, qty: "4", id: SL3 }]);
    const rows = await db.select().from(inventoryBalances).where(eq(inventoryBalances.specId, S_NOSPLIT));
    expect(Number(rows[0]?.quantity)).toBe(6);
  });
});

test("inventory_balances: 確定を取り消すと総重量が在庫に戻り、紐づいた販売の kg も引かれ直す（Review Focus 2）", async () => {
  await withRollback(async (db) => {
    await masters(db);
    const [L, SL] = [nextId(), nextId()];
    await purchase(db, { partner: PA }, [
      { spec: S_WEIGHT, partner: PA, gross: "500", qty: "480", id: L, fixed: true },
    ]);
    await sales(db, { customer: PB }, [{ spec: S_WEIGHT, partner: PA, qty: "300", id: SL }]);
    await allocate1(db, SL, L, 300);
    expect(await weightStock(db)).toBe(0);
    await run(db, `update purchase_lines set fixed_at = NULL where id = '${L}'`);
    expect(await weightStock(db)).toBe(200);
  });
});

test("inventory_balances: 収穫（清算重量＝総重量で保存）も総重量で入り、確定で 0", async () => {
  await withRollback(async (db) => {
    await masters(db);
    const L = nextId();
    await purchase(db, { kind: "harvest", partner: SELF }, [
      { spec: S_WEIGHT, partner: SELF, gross: "80", qty: "80", id: L },
    ]);
    expect(await weightStock(db)).toBe(80);
    await run(db, `update purchase_lines set fixed_at = now() where id = '${L}'`);
    expect(await weightStock(db)).toBe(0);
  });
});

test("inventory_balance_auxiliaries: 仕入の付帯は確定で 0、販売の付帯は最初の紐づけが未確定のときだけ引く（紐づけない重量清算は引かない）", async () => {
  await withRollback(async (db) => {
    await masters(db);
    // 付帯数量の種類はコンテナ（C_SPLIT の区分）なので、重量清算の区分にも 1 つ作る
    const AUXW = nextId();
    await run(
      db,
      `insert into auxiliary_quantity_types (id, item_category_id, name, unit_id) values ('${AUXW}', '${C_WEIGHT}', '箱', '${UNIT}')`,
    );
    const [L, SL, SL2] = [nextId(), nextId(), nextId()];
    await purchase(db, { partner: PA }, [{ spec: S_WEIGHT, partner: PA, gross: "500", qty: null, id: L }]);
    await sales(db, { customer: PB }, [
      { spec: S_WEIGHT, partner: PA, qty: "300", id: SL },
      { spec: S_WEIGHT, partner: PA, qty: "50", id: SL2 },
    ]);
    await allocate1(db, SL, L, 300);
    const aux = (table: string, line: string, q: number) =>
      run(
        db,
        `insert into ${table} (line_id, auxiliary_quantity_type_id, name, unit_name, quantity) values ('${line}', '${AUXW}', '箱', '個', ${q})`,
      );
    await aux("purchase_line_auxiliaries", L, 10);
    await aux("sales_line_auxiliaries", SL, 4);
    await aux("sales_line_auxiliaries", SL2, 3); // 紐づけが無い重量清算の販売は引かない
    const qtyOf = async () =>
      (await db.select().from(inventoryBalanceAuxiliaries).where(eq(inventoryBalanceAuxiliaries.specId, S_WEIGHT))).map(
        (r) => Number(r.quantity),
      );
    expect(await qtyOf()).toEqual([6]);
    await run(db, `update purchase_lines set fixed_at = now() where id = '${L}'`);
    expect(await qtyOf()).toEqual([]);
  });
});

test("inventory_balance_auxiliaries: 標準の区分の紐づけない販売は、今のまま付帯を引く", async () => {
  await withRollback(async (db) => {
    await masters(db);
    const [L, SL] = [nextId(), nextId()];
    await purchase(db, { partner: PA }, [{ spec: S_SPLIT, partner: PA, qty: "5", id: L }]);
    await sales(db, { customer: PB }, [{ spec: S_SPLIT, partner: PA, qty: "1", id: SL }]);
    const aux = (table: string, line: string, q: number) =>
      run(
        db,
        `insert into ${table} (line_id, auxiliary_quantity_type_id, name, unit_name, quantity) values ('${line}', '${AUX}', 'コンテナ', '個', ${q})`,
      );
    await aux("purchase_line_auxiliaries", L, 5);
    await aux("sales_line_auxiliaries", SL, 2);
    const rows = await db
      .select()
      .from(inventoryBalanceAuxiliaries)
      .where(eq(inventoryBalanceAuxiliaries.specId, S_SPLIT));
    expect(rows.map((r) => [r.partnerId, Number(r.quantity)])).toEqual([[PA, 3]]);
  });
});

test("inventory_balance_auxiliaries: 残が 0 の行は出さない", async () => {
  await withRollback(async (db) => {
    await masters(db);
    const [L1, L2, L3] = [nextId(), nextId(), nextId()];
    await purchase(db, { partner: PA }, [
      { spec: S_SPLIT, partner: PA, qty: "5", id: L1 },
      { spec: S_SPLIT, partner: PB, qty: "5", id: L2 },
    ]);
    await sales(db, { customer: PB }, [{ spec: S_SPLIT, partner: PB, qty: "1", id: L3 }]);
    const aux = (table: string, line: string, q: number) =>
      run(
        db,
        `insert into ${table} (line_id, auxiliary_quantity_type_id, name, unit_name, quantity) values ('${line}', '${AUX}', 'コンテナ', '個', ${q})`,
      );
    await aux("purchase_line_auxiliaries", L1, 2);
    await aux("purchase_line_auxiliaries", L2, 3);
    await aux("sales_line_auxiliaries", L3, 3); // PB は 3 − 3 = 0
    const adj = await adjust(db, S_SPLIT, PA, 1);
    await run(
      db,
      `insert into inventory_adjustment_auxiliaries (adjustment_id, auxiliary_quantity_type_id, name, unit_name, before, after, delta) values ('${adj}', '${AUX}', 'コンテナ', '個', 0, 1, 1)`,
    );

    const rows = await db
      .select()
      .from(inventoryBalanceAuxiliaries)
      .where(eq(inventoryBalanceAuxiliaries.specId, S_SPLIT));
    expect(rows.map((r) => ({ ...r, quantity: Number(r.quantity) }))).toEqual([
      { specId: S_SPLIT, partnerId: PA, auxiliaryQuantityTypeId: AUX, name: "コンテナ", unitName: "個", quantity: 3 },
    ]);
  });
});

test("offset_amounts: 今の額は世代番号のいちばん大きい行", async () => {
  await withRollback(async (db) => {
    await masters(db);
    const r = await unit(db, "receivable", PA, 0);
    const p = await unit(db, "payable", PA, 0);
    const o = nextId();
    await run(
      db,
      `insert into offsets (id, partner_id, receivable_unit_id, payable_unit_id, offset_date) values ('${o}', '${PA}', '${r}', '${p}', '2026-12-01')`,
    );
    await run(
      db,
      `insert into offset_generations (offset_id, generation, amount, offset_date, memo) values ('${o}', 1, 500, '2026-12-01', NULL), ('${o}', 3, 300, '2026-12-05', '後'), ('${o}', 2, 700, '2026-12-03', '中')`,
    );
    expect(await db.select().from(offsetAmounts).where(eq(offsetAmounts.offsetId, o))).toEqual([
      { offsetId: o, generation: 3, amount: 300, memo: "後", offsetDate: "2026-12-05" },
    ]);
  });
});

test("未充当: 返金を返金充当でリンクすれば TX ごと、リンクしない返金があれば「符号付き合計 − 請求充当」", async () => {
  await withRollback(async (db) => {
    await masters(db);
    // PA: 入金 10000、請求充当 6000、返金 −1000 を返金充当でリンク → 3000
    const ua = await unit(db, "receivable", PA, 10000);
    const e1 = await cash(db, "receivable", PA, 10000);
    const e2 = await cash(db, "receivable", PA, -1000);
    await allocate(db, "receivable", e1, ua, 6000);
    await refund(db, "receivable", e1, e2, 1000);
    await cash(db, "receivable", PA, 999, true); // 取消は数えない
    // PB: 同じ額で返金をリンクしない → 9000 − 6000 = 3000（TX ごとの和なら 4000）
    const ub = await unit(db, "receivable", PB, 10000);
    const e3 = await cash(db, "receivable", PB, 10000);
    await cash(db, "receivable", PB, -1000);
    await allocate(db, "receivable", e3, ub, 6000);

    const [b1] = await db.select().from(cashEntryBalances).where(eq(cashEntryBalances.cashEntryId, e1));
    expect(b1).toMatchObject({ allocatedAmount: 6000, refundSourceAmount: 1000, unallocatedAmount: 3000 });
    const [b2] = await db.select().from(cashEntryBalances).where(eq(cashEntryBalances.cashEntryId, e2));
    expect(b2).toMatchObject({ refundTargetAmount: 1000, unlinkedRefundAmount: 0 });

    const sums = await db
      .select({ partnerId: partnerActivitySummaries.partnerId, deposit: partnerActivitySummaries.depositBalance })
      .from(partnerActivitySummaries)
      .where(inArray(partnerActivitySummaries.partnerId, [PA, PB]))
      .orderBy(partnerActivitySummaries.partnerName);
    expect(sums).toEqual([
      { partnerId: PA, deposit: 3000 },
      { partnerId: PB, deposit: 3000 },
    ]);
  });
});

test("partner_activity_summaries: 支払総額から未確定の支払を除く。仕入の件数と未算入はヘッダの仕入先がある仕入だけ。自社と利用停止は出ない", async () => {
  await withRollback(async (db) => {
    await masters(db);
    const up1 = await unit(db, "payable", PA, 5000);
    await unit(db, "payable", PA, 2000);
    await unit(db, "receivable", PA, 8000, 6000);
    await purchase(db, { partner: PA, unit: up1 }, [{ spec: S_NOSPLIT, partner: PA, qty: null }]); // 未確定
    await purchase(db, { partner: PA }, [
      { spec: S_NOSPLIT, partner: PA, qty: "1", amount: 1000 },
      { spec: S_NOSPLIT, partner: PA, qty: "1", amount: 500, mode: "inclusive" },
    ]);
    await purchase(db, { partner: null }, [{ spec: S_NOSPLIT, partner: PA, qty: "1", amount: 70 }]);
    await purchase(db, { kind: "harvest", partner: PA }, [{ spec: S_NOSPLIT, partner: PA, qty: "1", amount: 80 }]);
    await purchase(db, { partner: PA, voided: true }, [{ spec: S_NOSPLIT, partner: PA, qty: "1", amount: 90 }]);
    await sales(db, { customer: PA }, [{ spec: S_NOSPLIT, partner: null, qty: "1", amount: 300 }]);
    await sales(db, { customer: SELF }, [{ spec: S_NOSPLIT, partner: null, qty: "1", amount: 300 }]);
    await sales(db, { customer: PS }, [{ spec: S_NOSPLIT, partner: null, qty: "1", amount: 300 }]);

    const rows = await db
      .select()
      .from(partnerActivitySummaries)
      .where(inArray(partnerActivitySummaries.partnerId, [PA, SELF, PS]));
    expect(rows).toEqual([
      {
        partnerId: PA,
        partnerName: "a",
        isSupplier: true,
        isCustomer: true,
        receivableOpen: 2000,
        payableOpen: 7000,
        unassignedReceivableTaxExcluded: 300,
        unassignedReceivableTaxIncluded: 0,
        unassignedPayableTaxExcluded: 1000,
        unassignedPayableTaxIncluded: 500,
        depositBalance: 0,
        prepaidBalance: 0,
        purchaseCount: 2,
        payableTargetTotal: 2000,
        salesCount: 1,
        receivableTargetTotal: 8000,
      },
    ]);
  });
});

test("document_daily_totals: 外税と内税を別の列に出す。収穫は仕入に入れ、取消は数えない", async () => {
  await withRollback(async (db) => {
    await masters(db);
    const date = "1999-01-02";
    await purchase(db, { partner: PA, date }, [
      { spec: S_NOSPLIT, partner: PA, qty: "1", amount: 1000 },
      { spec: S_NOSPLIT, partner: PA, qty: "1", amount: 500, mode: "inclusive" },
      { spec: S_NOSPLIT, partner: PA, qty: null }, // 未確定
    ]);
    await purchase(db, { kind: "harvest", partner: SELF, date }, [
      { spec: S_NOSPLIT, partner: SELF, qty: "1", amount: 200 },
    ]);
    await purchase(db, { partner: PA, date }, []); // 明細の無い伝票も 1 件
    await purchase(db, { partner: PA, date, voided: true }, [{ spec: S_NOSPLIT, partner: PA, qty: "1", amount: 9 }]);
    await sales(db, { customer: PB, date }, [{ spec: S_NOSPLIT, partner: null, qty: "1", amount: 300 }]);

    const rows = await db
      .select()
      .from(documentDailyTotals)
      .where(eq(documentDailyTotals.bizDate, date))
      .orderBy(documentDailyTotals.stream);
    expect(rows).toEqual([
      { bizDate: date, stream: "purchase", docCount: 3, amountTaxExcluded: 1200, amountTaxIncluded: 500 },
      { bizDate: date, stream: "sales", docCount: 1, amountTaxExcluded: 300, amountTaxIncluded: 0 },
    ]);
  });
});

test("ビューは呼び出した人の権限で読む（anon と authenticated は表の権限が無いので読めない）", async () => {
  await withRollback(async (db) => {
    const rows = await db.execute<{ relname: string; invoker: boolean; anon: boolean }>(sql`
      select c.relname, coalesce('security_invoker=true' = any(c.reloptions), false) as invoker,
             has_table_privilege('anon', c.oid, 'select') or has_table_privilege('authenticated', c.oid, 'select') as anon
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind = 'v' order by c.relname`);
    expect(rows.map((r) => r.relname)).toEqual([
      "cash_entry_balances",
      "document_daily_totals",
      "inventory_balance_auxiliaries",
      "inventory_balances",
      "inventory_movement_auxiliaries",
      "inventory_movements",
      "offset_amounts",
      "partner_activity_summaries",
    ]);
    expect(rows.every((r) => r.invoker && !r.anon)).toBe(true);
  });
});

const link = (db: Db, salesLine: string, purchaseLine: string, quantity: number, sortOrder: number) =>
  run(
    db,
    `insert into sales_line_allocations (sales_line_id, purchase_line_id, quantity, sort_order) values ('${salesLine}', '${purchaseLine}', ${quantity}, ${sortOrder})`,
  );

async function allocatedFixture(db: Db) {
  await masters(db);
  const [P1, P2, SL] = [nextId(), nextId(), nextId()];
  await purchase(db, { partner: PA }, [{ spec: S_SPLIT, partner: PA, qty: "1000", id: P1 }]);
  await purchase(db, { partner: PB }, [{ spec: S_SPLIT, partner: PB, qty: "400", id: P2 }]);
  const doc = await sales(db, { customer: PB }, [{ spec: S_SPLIT, partner: PB, qty: "500", id: SL }]);
  // 並び順の逆に入れる（付帯の「先頭の紐づけ」が入れた順でなく sort_order で決まるのを確かめる）
  await link(db, SL, P2, 200, 2);
  await link(db, SL, P1, 300, 1);
  return { SL, doc };
}

const stock = async (db: Db) => {
  const rows = await db.select().from(inventoryBalances).where(eq(inventoryBalances.specId, S_SPLIT));
  return Object.fromEntries(rows.map((r) => [r.partnerId, Number(r.quantity)]));
};

test("inventory_balances: 紐づけた販売は仕入の明細の仕入先から引き、source_partner_id は見ない。紐づけない販売は今の式。取消で戻る", async () => {
  await withRollback(async (db) => {
    const { doc } = await allocatedFixture(db);
    expect(await stock(db)).toEqual({ [PA]: 700, [PB]: 200 });

    await sales(db, { customer: PB }, [{ spec: S_SPLIT, partner: PA, qty: "50" }]);
    expect(await stock(db)).toEqual({ [PA]: 650, [PB]: 200 });

    await run(db, `update sales_documents set voided_at = now() where id = '${doc}'`);
    expect(await stock(db)).toEqual({ [PA]: 950, [PB]: 400 });
  });
});

test("inventory_balance_auxiliaries: 紐づけた販売の付帯は、先頭の紐づけの仕入先から引く", async () => {
  await withRollback(async (db) => {
    const { SL } = await allocatedFixture(db);
    await run(
      db,
      `insert into sales_line_auxiliaries (line_id, auxiliary_quantity_type_id, name, unit_name, quantity) values ('${SL}', '${AUX}', 'コンテナ', '個', 5)`,
    );
    const rows = await db
      .select()
      .from(inventoryBalanceAuxiliaries)
      .where(eq(inventoryBalanceAuxiliaries.specId, S_SPLIT));
    expect(rows.map((r) => [r.partnerId, Number(r.quantity)])).toEqual([[PA, -5]]);
  });
});

const movementsOf = (db: Db, specs: string[]) =>
  db.select().from(inventoryMovements).where(inArray(inventoryMovements.specId, specs));

test("inventory_movements: 紐づけた販売の行は紐づけの id と sort_order を持ち、ほかの行は null（F-042）", async () => {
  await withRollback(async (db) => {
    const { SL } = await allocatedFixture(db);
    await sales(db, { customer: PB }, [{ spec: S_SPLIT, partner: PA, qty: "5" }]); // 紐づけない販売
    await adjust(db, S_SPLIT, PA, -1);
    const allocations = await run(
      db,
      `select id, sort_order from sales_line_allocations where sales_line_id = '${SL}' order by sort_order`,
    );
    const rows = await movementsOf(db, [S_SPLIT]);
    const linked = rows.filter((m) => m.lineId === SL).sort((a, b) => a.sortOrder! - b.sortOrder!);
    expect(linked.map((m) => [m.allocationId, m.sortOrder])).toEqual([...allocations].map((a) => [a.id, a.sort_order]));
    expect(linked.map((m) => m.sortOrder)).toEqual([1, 2]);
    const others = rows.filter((m) => m.lineId !== SL);
    expect(others.map((m) => m.kind).sort()).toEqual(["purchase", "purchase", "sales", "stocktake"]);
    expect(others.every((m) => m.allocationId === null && m.sortOrder === null)).toBe(true);
  });
});

test("inventory_movements: 合計は inventory_balances と一致する（標準・重量清算の未確定と確定・紐づけあり／なし・収穫・調整）", async () => {
  await withRollback(async (db) => {
    await masters(db);
    const [W1, W2, SL1, SL2, P1] = [nextId(), nextId(), nextId(), nextId(), nextId()];
    await purchase(db, { partner: PA }, [
      { spec: S_WEIGHT, partner: PA, gross: "500", qty: null, id: W1 },
      { spec: S_WEIGHT, partner: PA, gross: "200", qty: "190", id: W2, fixed: true },
      { spec: S_SPLIT, partner: PA, qty: "10", id: P1 },
      { spec: S_NOSPLIT, partner: PB, qty: "8" },
    ]);
    await purchase(db, { kind: "harvest", partner: SELF }, [{ spec: S_SPLIT, partner: SELF, qty: "3" }]);
    await sales(db, { customer: PB }, [
      { spec: S_WEIGHT, partner: PA, qty: "100", id: SL1 },
      { spec: S_WEIGHT, partner: PA, qty: "50", id: SL2 },
      { spec: S_WEIGHT, partner: PA, qty: "30" }, // 紐づけない重量清算
      { spec: S_SPLIT, partner: PB, qty: "2" }, // 紐づけない標準
    ]);
    await link(db, SL1, W1, 100, 0);
    await link(db, SL2, W2, 50, 0); // 確定した明細への紐づけ
    await adjust(db, S_SPLIT, PA, -1);
    await adjust(db, S_NOSPLIT, null, 2);

    const specs = [S_SPLIT, S_NOSPLIT, S_WEIGHT];
    const sums: Record<string, number> = {};
    for (const m of await movementsOf(db, specs)) {
      const k = `${m.specId}/${m.partnerId}`;
      sums[k] = (sums[k] ?? 0) + Number(m.quantity);
    }
    const balances = await db.select().from(inventoryBalances).where(inArray(inventoryBalances.specId, specs));
    expect(sums).toEqual(Object.fromEntries(balances.map((r) => [`${r.specId}/${r.partnerId}`, Number(r.quantity)])));
    expect(sums).toEqual({
      [`${S_WEIGHT}/null`]: 400,
      [`${S_SPLIT}/${PA}`]: 9,
      [`${S_SPLIT}/${PB}`]: -2,
      [`${S_SPLIT}/${SELF}`]: 3,
      [`${S_NOSPLIT}/null`]: 10,
    });
    const harvest = (await movementsOf(db, [S_SPLIT])).filter((m) => m.kind === "harvest");
    expect(harvest.map((m) => [m.partnerId, Number(m.quantity)])).toEqual([[SELF, 3]]);
  });
});

test("inventory_movements: 確定した明細とその紐づけは 0 で excluded='fixed'、紐づけない重量清算の販売は 0 で 'unallocated'", async () => {
  await withRollback(async (db) => {
    await masters(db);
    const [W1, W2, SL1, SL2, SL3] = [nextId(), nextId(), nextId(), nextId(), nextId()];
    await purchase(db, { partner: PA }, [
      { spec: S_WEIGHT, partner: PA, gross: "500", qty: null, id: W1 },
      { spec: S_WEIGHT, partner: PA, gross: "200", qty: "190", id: W2, fixed: true },
    ]);
    await sales(db, { customer: PB }, [
      { spec: S_WEIGHT, partner: PA, qty: "100", id: SL1 },
      { spec: S_WEIGHT, partner: PA, qty: "50", id: SL2 },
      { spec: S_WEIGHT, partner: PA, qty: "30", id: SL3 },
    ]);
    await link(db, SL1, W1, 100, 0);
    await link(db, SL2, W2, 50, 0);

    const rows = (await movementsOf(db, [S_WEIGHT])).map((m) => ({
      kind: m.kind,
      lineId: m.lineId,
      quantity: Number(m.quantity),
      excluded: m.excluded,
      settledPending: m.settledPending,
      sourcePartnerId: m.sourcePartnerId,
    }));
    expect(rows).toEqual(
      expect.arrayContaining([
        { kind: "purchase", lineId: W1, quantity: 500, excluded: null, settledPending: true, sourcePartnerId: PA },
        { kind: "purchase", lineId: W2, quantity: 0, excluded: "fixed", settledPending: false, sourcePartnerId: PA },
        { kind: "sales", lineId: SL1, quantity: -100, excluded: null, settledPending: false, sourcePartnerId: PA },
        { kind: "sales", lineId: SL2, quantity: 0, excluded: "fixed", settledPending: false, sourcePartnerId: PA },
        {
          kind: "sales",
          lineId: SL3,
          quantity: 0,
          excluded: "unallocated",
          settledPending: false,
          sourcePartnerId: PA,
        },
      ]),
    );
    expect(rows).toHaveLength(5);
  });
});

test("inventory_movements: 販売の行だけ customer_id を持ち、仕入の行は null（legacy Sales_change_log_includes_customer・Purchase_change_log_has_no_customer）", async () => {
  await withRollback(async (db) => {
    await masters(db);
    const pdoc = await purchase(db, { partner: PA }, [{ spec: S_SPLIT, partner: PA, qty: "10" }]);
    const sdoc = await sales(db, { customer: PB }, [{ spec: S_SPLIT, partner: PA, qty: "10" }]);
    const rows = await movementsOf(db, [S_SPLIT]);
    const byKind = Object.fromEntries(rows.map((m) => [m.kind, m]));
    expect(byKind.sales).toMatchObject({ customerId: PB, partnerId: PA, sourcePartnerId: PA, documentId: sdoc });
    expect(byKind.sales?.documentNumber).toBe(`S-${sdoc}`);
    expect(byKind.purchase).toMatchObject({ customerId: null, partnerId: PA, documentId: pdoc, bizDate: "2026-12-01" });
  });
});

test("inventory_movements: 取消した伝票と在庫 OFF の区分の動きは出ない（Review Focus 3）", async () => {
  await withRollback(async (db) => {
    await masters(db);
    const L = nextId();
    await purchase(db, { partner: PA, voided: true }, [{ spec: S_SPLIT, partner: PA, qty: "10", id: L }]);
    await purchase(db, { partner: PA }, [{ spec: S_OFF, partner: PA, qty: "10" }]);
    const SL = nextId();
    await sales(db, { customer: PB, voided: true }, [{ spec: S_SPLIT, partner: PA, qty: "1", id: SL }]);
    await link(db, SL, L, 1, 0);
    await sales(db, { customer: PB }, [{ spec: S_OFF, partner: PA, qty: "1" }]);
    await adjust(db, S_OFF, null, 1);
    expect(await movementsOf(db, [S_SPLIT, S_OFF])).toEqual([]);
  });
});

test("inventory_movements: 調整は stocktake の行で、biz_date は occurred_at の JST の日付、前後と理由を持つ", async () => {
  await withRollback(async (db) => {
    await masters(db);
    const id = await adjust(db, S_SPLIT, PA, -3, { before: 10, reason: "discard", occurredAt: "2090-01-31T16:00:00Z" });
    const [m] = await movementsOf(db, [S_SPLIT]);
    expect(m).toMatchObject({
      kind: "stocktake",
      adjustmentId: id,
      partnerId: PA,
      sourcePartnerId: PA,
      bizDate: "2090-02-01",
      reason: "discard",
      documentId: null,
      lineId: null,
      customerId: null,
      excluded: null,
    });
    expect([m?.quantity, m?.quantityBefore, m?.quantityAfter].map(Number)).toEqual([-3, 10, 7]);
  });
});

test("inventory_movement_auxiliaries: 紐づけが 2 つの販売明細の付帯は 1 行（最初の紐づけの仕入先）。合計は inventory_balance_auxiliaries と一致", async () => {
  await withRollback(async (db) => {
    const { SL } = await allocatedFixture(db);
    await run(
      db,
      `insert into sales_line_auxiliaries (line_id, auxiliary_quantity_type_id, name, unit_name, quantity) values ('${SL}', '${AUX}', 'コンテナ', '個', 5)`,
    );
    const rows = await db
      .select()
      .from(inventoryMovementAuxiliaries)
      .where(eq(inventoryMovementAuxiliaries.specId, S_SPLIT));
    expect(rows.map((r) => ({ ...r, quantity: Number(r.quantity) }))).toEqual([
      {
        kind: "sales",
        lineId: SL,
        adjustmentId: null,
        specId: S_SPLIT,
        partnerId: PA,
        auxiliaryQuantityTypeId: AUX,
        name: "コンテナ",
        unitName: "個",
        quantity: -5,
        excluded: null,
      },
    ]);
    const balances = await db
      .select()
      .from(inventoryBalanceAuxiliaries)
      .where(eq(inventoryBalanceAuxiliaries.specId, S_SPLIT));
    expect(balances.map((r) => [r.partnerId, Number(r.quantity)])).toEqual([[PA, -5]]);
  });
});

test("inventory_balances: 仕入の無い仕入先への紐づけない重量清算の販売は、残の行を作らない（動きには 0・unallocated で出る）", async () => {
  await withRollback(async (db) => {
    await masters(db);
    const [cat, spec, SL] = [nextId(), nextId(), nextId()];
    await run(
      db,
      `insert into item_categories (id, name, default_tax_category_id, pricing_mode, tracks_inventory, split_inventory_by_supplier, allows_auxiliary_quantity)
       values ('${cat}', 'c-${cat}', '${TAX}', 'weight_settlement', true, true, true)`,
    );
    await run(
      db,
      `insert into items (id, category_id, name, unit_id) values ('${spec}', '${cat}', 'i-${spec}', '${UNIT}')`,
    );
    await run(db, `insert into specs (id, item_id, name, is_base) values ('${spec}', '${spec}', '__BASE__', true)`);
    await purchase(db, { partner: PA }, [{ spec, partner: PA, gross: "500", qty: null }]);
    await sales(db, { customer: PA }, [{ spec, partner: PB, qty: "30", id: SL }]);

    const balances = await db.select().from(inventoryBalances).where(eq(inventoryBalances.specId, spec));
    expect(balances.map((r) => [r.partnerId, Number(r.quantity)])).toEqual([[PA, 500]]);
    const sale = (await movementsOf(db, [spec])).filter((m) => m.lineId === SL);
    expect(sale.map((m) => [m.partnerId, Number(m.quantity), m.excluded])).toEqual([[PB, 0, "unallocated"]]);
  });
});
