// 責務: 請求／支払の段のロック（設計 §5.5）。請求／支払の行をロックするのはここだけ。
//       種から取り消していない相殺でつながる成分を ID 昇順で FOR NO KEY UPDATE し、読み直して、ロックした id のトークンを返す。
//       1 トランザクションで 1 回だけ（2 回目は小さい ID を後から取りうるので例外）。請求／支払の行を書くのはトークンに入った行だけ。
//       次の段（入金／出金）の先取り lockAllocatedEntries もここ
import "server-only";

import { and, asc, eq, inArray, or, sql } from "drizzle-orm";

import type { Db } from "@/platform/db/client";
import { carryovers, cashAllocations, cashEntries, settlementUnits } from "@/platform/db/schema";
import { conflict } from "@/platform/errors";

declare const scopeBrand: unique symbol;
/** lockSettlementScope がロックした請求／支払の id（ID 昇順）。ほかに作れるのは createdUnitScope（closeSettlementUnit の "created" が、同じトランザクションで作ったばかりの行に使うだけ）*/
export type SettlementScope = { readonly unitIds: readonly string[]; readonly [scopeBrand]: true };

/** lockSettlementScope を呼んだトランザクション（tx のオブジェクト。入れ子の savepoint は別のオブジェクト） */
const locked = new WeakSet<Db>();

const uuidArray = (ids: readonly string[]) =>
  sql`ARRAY[${sql.join(
    ids.map((id) => sql`${id}`),
    sql`, `,
  )}]::uuid[]`;

/** ロックせずに、種から取り消していない相殺でたどれる請求／支払の id（種を含む・ID 昇順）。繰越はたどらない */
export async function readOffsetComponent(db: Db, seedIds: readonly string[]): Promise<string[]> {
  if (seedIds.length === 0) return [];
  const rows = await db.execute<{ id: string }>(sql`
    WITH RECURSIVE component(id) AS (
      SELECT unnest(${uuidArray(seedIds)})
      UNION
      SELECT CASE WHEN o.receivable_unit_id = c.id THEN o.payable_unit_id ELSE o.receivable_unit_id END
      FROM component c
      JOIN offsets o ON NOT o.cancelled AND (o.receivable_unit_id = c.id OR o.payable_unit_id = c.id)
    )
    SELECT id FROM component ORDER BY id`);
  return rows.map((r) => r.id);
}

/** その請求／支払が元か先の、取り消していない繰越の相手（種そのものは除く・ID 昇順） */
export async function readCarryoverNeighbors(db: Db, unitIds: readonly string[]): Promise<string[]> {
  if (unitIds.length === 0) return [];
  const rows = await db
    .select({ fromUnitId: carryovers.fromUnitId, toUnitId: carryovers.toUnitId })
    .from(carryovers)
    .where(
      and(
        eq(carryovers.cancelled, false),
        or(inArray(carryovers.fromUnitId, [...unitIds]), inArray(carryovers.toUnitId, [...unitIds])),
      ),
    );
  const seeds = new Set(unitIds);
  return [...new Set(rows.flatMap((r) => [r.fromUnitId, r.toUnitId]).filter((id) => !seeds.has(id)))].sort();
}

/**
 * ① ロックせずに種の繰越の隣と成分（component: false なら種だけ。carryoverNeighbors: true なら隣も種に足してから）を読む
 * ② 成分を ID 昇順で FOR NO KEY UPDATE
 * ③ 読み直す: 成分か元の種の繰越の隣が①より増えていれば衝突（減っただけは通す）④ tx に印を付けてトークンを返す。
 * 無い・削除した種では止めない（呼び手が notFound にする）
 */
export async function lockSettlementScope(
  tx: Db,
  seedIds: readonly string[],
  opts: { component?: boolean; carryoverNeighbors?: boolean } = {},
): Promise<SettlementScope> {
  if (locked.has(tx)) throw new Error("lockSettlementScope は 1 トランザクションで 1 回");
  locked.add(tx);
  const seeds = [...new Set(seedIds)].sort();
  const neighbors = await readCarryoverNeighbors(tx, seeds);
  const roots = opts.carryoverNeighbors ? [...seeds, ...neighbors].sort() : seeds;
  const component = opts.component === false ? roots : await readOffsetComponent(tx, roots);
  if (component.length === 0) return { unitIds: [] } as unknown as SettlementScope;

  // NO KEY UPDATE: 子の行の外部キー（伝票の 2 回目の UPDATE の確かめ直し・充当・相殺など）が取る FOR KEY SHARE とぶつけない。
  // FOR UPDATE だと、伝票の段で R に KEY SHARE を持ったまま成分を待つ保存と、P → R と取る操作が待ちの輪になる。
  // 書き手どうしの排他はこのロックどうしで足りる（請求／支払を書くのは全部ここを通る）。
  // キーの列（id・unit_number・side）を変える UPDATE は KEY SHARE とぶつかる。今は番号の付け直し（saveSettlementUnit）だけで、
  // R の伝票を先にロックし、R の子を入れる人は皆このロックを持つので輪にならない。settlement_units の一意・外部キーの先の列を書く UPDATE を足したら確かめ直す
  await tx
    .select({ id: settlementUnits.id })
    .from(settlementUnits)
    .where(inArray(settlementUnits.id, component))
    .orderBy(asc(settlementUnits.id))
    .for("no key update");

  if (opts.component !== false && (await readOffsetComponent(tx, roots)).some((id) => !component.includes(id)))
    throw conflict();
  if ((await readCarryoverNeighbors(tx, seeds)).some((id) => !neighbors.includes(id))) throw conflict();
  return { unitIds: component } as unknown as SettlementScope;
}

/** 同じトランザクションで INSERT したばかりの請求／支払 1 件のトークン（他のトランザクションから見えないのでロックは要らない）。closeSettlementUnit の "created" だけが使う */
export const createdUnitScope = (unitId: string): SettlementScope =>
  ({ unitIds: [unitId] }) as unknown as SettlementScope;

/**
 * トークンの請求／支払に取り消していない充当を持つ入金／出金を ID 昇順で FOR UPDATE（仮決定 27）。
 * settleUnitCash の超過外しが充当を入れ直すと外部キーでその入金を FOR KEY SHARE で取るので、先に 請求／支払 → 入金 の順で取っておく
 */
export async function lockAllocatedEntries(tx: Db, scope: SettlementScope): Promise<void> {
  if (scope.unitIds.length === 0) return;
  await tx
    .select({ id: cashEntries.id })
    .from(cashEntries)
    .where(inArray(cashEntries.id, allocatedEntryIds(tx, scope)))
    .orderBy(asc(cashEntries.id))
    .for("update");
}

/** トークンの請求／支払に取り消していない充当を持つ入金／出金の id（副問い合わせ。unitIds が空でないときに使う） */
export const allocatedEntryIds = (tx: Db, scope: SettlementScope) =>
  tx
    .select({ id: cashAllocations.cashEntryId })
    .from(cashAllocations)
    .where(and(inArray(cashAllocations.settlementUnitId, [...scope.unitIds]), eq(cashAllocations.cancelled, false)));

/** トークンに無い請求／支払を書こうとしたらプログラムの誤り */
export function assertInScope(scope: SettlementScope, unitId: string): void {
  if (!scope.unitIds.includes(unitId)) throw new Error(`ロックしていない請求／支払を書こうとした: ${unitId}`);
}
