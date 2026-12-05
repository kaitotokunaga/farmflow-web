// 責務: 新しいプロジェクトに戻した旧のダンプ（public）を legacy に名前を変え、空の public を作り直す（設計 §7）。呼び出し側のトランザクションの中で使う
import { readFileSync } from "node:fs";

import type { TransactionSql } from "postgres";

/** 旧のスキーマにある表・ビューの名前（legacy-schema.sql から取る）。今の DB に無い表（§6.1）も足す */
function legacyNames(): Set<string> {
  const ddl = readFileSync(new URL("./legacy-schema.sql", import.meta.url), "utf8");
  const names = [...ddl.matchAll(/CREATE (?:TABLE|MATERIALIZED VIEW|VIEW) legacy\."?(\w+)"?/g)].map((m) => m[1]);
  return new Set([...names, "settlement_unit_carryover_refs"]);
}

export async function prepareLegacy(sql: TransactionSql): Promise<void> {
  const [{ exists }] = await sql<{ exists: boolean }[]>`
    SELECT EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'legacy') AS exists`;
  if (exists) throw new Error("legacy スキーマがもうある");

  const known = legacyNames();
  const objects = await sql<{ name: string }[]>`
    SELECT relname AS name FROM pg_class
    WHERE relnamespace = 'public'::regnamespace AND relkind IN ('r', 'p', 'v', 'm', 'f') ORDER BY 1`;
  const foreign = objects.map((o) => o.name).filter((n) => !known.has(n));
  if (foreign.length > 0) throw new Error(`public に旧のものでない表がある: ${foreign.join(", ")}`);
  if (objects.length === 0) throw new Error("public に旧の表が無い（ダンプを戻していない）");

  await sql`ALTER SCHEMA public RENAME TO legacy`;
  // 旧の public にあった anon・authenticated の権限は名前を変えても legacy に付いていくので、全部外す（legacy は業務データの全部を持つ）
  await sql.unsafe(`DO $$
DECLARE r text; d record;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON SCHEMA legacy FROM %I', r);
      EXECUTE format('REVOKE ALL ON ALL TABLES IN SCHEMA legacy FROM %I', r);
      EXECUTE format('REVOKE ALL ON ALL SEQUENCES IN SCHEMA legacy FROM %I', r);
      EXECUTE format('REVOKE ALL ON ALL FUNCTIONS IN SCHEMA legacy FROM %I', r);
      FOR d IN SELECT DISTINCT pg_get_userbyid(defaclrole) AS owner FROM pg_default_acl
               WHERE defaclnamespace = 'legacy'::regnamespace LOOP
        EXECUTE format('ALTER DEFAULT PRIVILEGES FOR ROLE %I IN SCHEMA legacy REVOKE ALL ON TABLES FROM %I', d.owner, r);
        EXECUTE format('ALTER DEFAULT PRIVILEGES FOR ROLE %I IN SCHEMA legacy REVOKE ALL ON SEQUENCES FROM %I', d.owner, r);
        EXECUTE format('ALTER DEFAULT PRIVILEGES FOR ROLE %I IN SCHEMA legacy REVOKE ALL ON FUNCTIONS FROM %I', d.owner, r);
      END LOOP;
    END IF;
  END LOOP;
END
$$`);
  await sql`CREATE SCHEMA public`;
  // Supabase の既定（手元の Postgres には anon などが無いので、あるロールにだけ付ける）
  await sql.unsafe(`DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['postgres', 'anon', 'authenticated', 'service_role'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('GRANT USAGE ON SCHEMA public TO %I', r);
    END IF;
  END LOOP;
END
$$`);
}
