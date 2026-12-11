// 責務: 切替の移行（設計 §6.6・§7）を代表データで通し、照合のずれと public が空でないときに止まることを確かめる（ロールバックで後片付け）
import { sql } from "drizzle-orm";
import postgres from "postgres";
import { expect, test } from "vitest";

import type { Db } from "@/platform/db/client";
import { testDatabaseUrl } from "@/testing/test-database";
import { withRollback } from "@/testing/with-rollback";

import { insertLegacySample, LegacySampleIds as I, truncatePublic } from "./fixtures/legacy-sample";
import { CutoverCheckError, postcheck } from "./postcheck";
import { prepareLegacy } from "./prepare-legacy";
import { runCutover } from "./run-cutover";
import { loadLegacyStore } from "./snapshots/load-legacy-store";

const TODAY = "2026-12-31";

const count = async (db: Db, table: string) =>
  (await db.execute<{ n: number }>(sql.raw(`SELECT count(*)::int AS n FROM ${table}`)))[0].n;

test("代表データで通り、レポートの件数が旧と同じ", async () => {
  await withRollback(async (db) => {
    await truncatePublic(db);
    await insertLegacySample(db);
    const report = await runCutover(db, TODAY);

    expect(report.counts.length).toBeGreaterThan(30);
    for (const c of report.counts) expect({ table: c.table, n: c.migrated }).toEqual({ table: c.table, n: c.legacy });
    expect(report.counts.find((c) => c.table === "settlement_unit_versions")?.migrated).toBe(7);
    expect(report.info.map((i) => i.name)).toContain("purchase_header_partner_null");
    // 種まきは最後に流れている（旧に無い 非課税 が入る）
    expect(await count(db, `tax_categories WHERE id = '12121212-1212-1212-1212-121212121201'`)).toBe(1);
  });
});

test("取消した請求でも通り、voided_at が入り、版の change は voided", async () => {
  await withRollback(async (db) => {
    await truncatePublic(db);
    await insertLegacySample(db);
    await runCutover(db, TODAY);
    expect(await count(db, `settlement_units WHERE id = '${I.invoiceVoid}' AND voided_at IS NOT NULL`)).toBe(1);
    expect(await count(db, `settlement_unit_versions WHERE id = '${I.invoiceVoidRev2}' AND change = 'voided'`)).toBe(1);
  });
});

test("public に 1 行でもあると、何も書かずに投げる", async () => {
  await withRollback(async (db) => {
    // 種まきの行が public に残っている
    await insertLegacySample(db);
    const partners = await count(db, "partners");
    await expect(runCutover(db, TODAY)).rejects.toThrow(/public が空でない/);
    expect(await count(db, "partners")).toBe(partners);
    expect(await count(db, "settlement_units")).toBe(0);
    expect(await count(db, "purchase_documents")).toBe(0);
  });
});

test("照合のずれ: 最新のリビジョンの tax_total を 1 円ずらすと「請求／支払ごとの金額」で止まる", async () => {
  await withRollback(async (db) => {
    await truncatePublic(db);
    await insertLegacySample(db);
    await db.execute(
      sql.raw(`UPDATE legacy.settlement_unit_revisions SET tax_total = tax_total + 1
               WHERE unit_id = '${I.invoice}' AND is_latest`),
    );
    const error = await runCutover(db, TODAY).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(CutoverCheckError);
    expect((error as CutoverCheckError).item).toBe("請求／支払ごとの金額");
    expect((error as CutoverCheckError).diffs.length).toBeGreaterThan(0);
  });
});

test("照合のずれ: 当初の改定の単価を旧の規格とずらすと「単価の当初」で止まる", async () => {
  await withRollback(async (db) => {
    await truncatePublic(db);
    await insertLegacySample(db);
    await runCutover(db, TODAY);
    await db.execute(
      sql.raw(
        `UPDATE price_revision_lines SET sales_unit_price = sales_unit_price + 1 WHERE spec_id = '${I.specWeight}'`,
      ),
    );
    const error = await postcheck(db, await loadLegacyStore(db, TODAY)).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(CutoverCheckError);
    expect((error as CutoverCheckError).item).toBe("単価の当初");
  });
});

test("prepareLegacy: 旧のダンプの public を legacy にし、空の public を作る。public に旧でない表があれば止める", async () => {
  const client = postgres(testDatabaseUrl(), { max: 1 });
  try {
    await client
      .begin(async (tx) => {
        // public は新のスキーマなので止まる（SAVEPOINT で戻して続ける）
        await expect(tx.savepoint((s) => prepareLegacy(s))).rejects.toThrow(/legacy スキーマがもうある/);
        // ダンプを戻した直後の形にする: 旧（legacy）を public に、新の public は脇へ
        await tx`ALTER SCHEMA public RENAME TO new_public`;
        await tx`ALTER SCHEMA legacy RENAME TO public`;
        await tx`CREATE TABLE public.not_legacy (id int)`;
        await expect(tx.savepoint((s) => prepareLegacy(s))).rejects.toThrow(/not_legacy/);
        await tx`DROP TABLE public.not_legacy`;

        await prepareLegacy(tx);
        const [r] = await tx<{ legacy: number; empty: number }[]>`
          SELECT (SELECT count(*) FROM pg_class WHERE relnamespace = 'legacy'::regnamespace AND relkind = 'r')::int AS legacy,
                 (SELECT count(*) FROM pg_class WHERE relnamespace = 'public'::regnamespace)::int AS empty`;
        expect(r.legacy).toBeGreaterThan(40);
        expect(r.empty).toBe(0);
        throw new Error("rollback");
      })
      .catch((e: unknown) => {
        if (!(e instanceof Error && e.message === "rollback")) throw e;
      });
  } finally {
    await client.end();
  }
});

test("prepareLegacy: 旧の public にあった anon・authenticated の権限を legacy から外す", async () => {
  const client = postgres(testDatabaseUrl(), { max: 1 });
  try {
    await client
      .begin(async (tx) => {
        // ダンプを戻した直後の形にして、Supabase の既定の権限を付ける（ロールが無ければこのトランザクションの中で作る）
        await tx`ALTER SCHEMA public RENAME TO new_public`;
        await tx`ALTER SCHEMA legacy RENAME TO public`;
        await tx.unsafe(`DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
END
$$`);
        await tx`GRANT USAGE ON SCHEMA public TO anon, authenticated`;
        await tx`GRANT SELECT ON ALL TABLES IN SCHEMA public TO anon, authenticated`;
        await tx`ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON TABLES TO anon, authenticated`;
        // 前提: この時点では anon が読める
        await tx
          .savepoint(async (s) => {
            await s`SET LOCAL ROLE anon`;
            await s`SELECT count(*) FROM public.partners`;
            throw new Error("undo");
          })
          .catch((e: unknown) => {
            if (!(e instanceof Error && e.message === "undo")) throw e;
          });

        await prepareLegacy(tx);

        for (const role of ["anon", "authenticated"]) {
          await expect(
            tx.savepoint(async (s) => {
              await s.unsafe(`SET LOCAL ROLE ${role}`);
              await s`SELECT count(*) FROM legacy.partners`;
            }),
          ).rejects.toThrow(/permission denied/);
        }
        const [r] = await tx<{ n: number }[]>`
          SELECT count(*)::int AS n FROM pg_default_acl a, aclexplode(a.defaclacl) x
          WHERE a.defaclnamespace = 'legacy'::regnamespace
            AND x.grantee IN (SELECT oid FROM pg_roles WHERE rolname IN ('anon', 'authenticated'))`;
        expect(r.n).toBe(0);
        throw new Error("rollback");
      })
      .catch((e: unknown) => {
        if (!(e instanceof Error && e.message === "rollback")) throw e;
      });
  } finally {
    await client.end();
  }
});

test("照合: 在庫・付帯の在庫が旧と違っても失敗にせず、報告に差の行が出る（設計 販売 3 §4.7）", async () => {
  await withRollback(async (db) => {
    await truncatePublic(db);
    await insertLegacySample(db);
    await runCutover(db, TODAY);
    await db.execute(sql.raw(`UPDATE purchase_lines SET quantity = quantity + 1 WHERE id = '${I.purchaseLine1}'`));
    await db.execute(
      sql.raw(`UPDATE purchase_line_auxiliaries SET quantity = quantity + 1 WHERE id = '${I.purchaseLine1Aux}'`),
    );
    const diffs = await postcheck(db, await loadLegacyStore(db, TODAY));
    const whats = new Set(diffs.map((d) => d.what));
    expect(whats).toEqual(new Set(["在庫", "付帯の在庫"]));
  });
});
