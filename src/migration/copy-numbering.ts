// 責務: 採番とバックアップの履歴を legacy から public へ移す（設計 §4.6・§6.1）
import type { Db } from "@/platform/db/client";

import { LEGACY_ENUMS as E, enumCase, ensureEnumError, runAll } from "./legacy-enum";

/** 既存の番号（{区分}-{yyyyMM}-{連番}）の scope・period ごとの連番の最大 */
export const EXISTING_NUMBERS = `
  SELECT m[1] AS scope, m[2] AS period, max(m[3]::int) AS max_value
  FROM (
    SELECT regexp_match(n, '^(P|H|S|INV|PAY)-([0-9]{6})-([0-9]+)$') AS m
    FROM (SELECT document_number AS n FROM legacy.purchase_documents
          UNION ALL SELECT document_number FROM legacy.sales_documents
          UNION ALL SELECT unit_number FROM legacy.settlement_units) numbers
  ) x
  WHERE m IS NOT NULL
  GROUP BY 1, 2`;

export async function copyNumbering(tx: Db): Promise<void> {
  await ensureEnumError(tx);
  await runAll(tx, [
    // last_value は旧の値と既存の番号の連番の最大の大きい方。番号だけあって採番の行が無い scope・period も足す
    `INSERT INTO number_sequences (scope, period, last_value)
     SELECT ${enumCase("coalesce(s.scope, x.scope)", E.numberScope, "number_scope", "number_sequences.scope")},
       coalesce(s.period, x.period), greatest(s.last_value, x.max_value)
     FROM legacy.number_sequences s FULL JOIN (${EXISTING_NUMBERS}) x ON x.scope = s.scope AND x.period = s.period`,
    // file_path は最後の要素だけを残す。旧で NULL の schema_migration_id は空文字にする（新は NOT NULL）
    `INSERT INTO backup_history (id, started_at, finished_at, status, file_name, error_message, schema_version)
     SELECT id, started_at, finished_at,
       ${enumCase("status", E.backupStatus, "backup_status", "backup_history.status")},
       regexp_replace(file_path, '^.*[\\\\/]', ''), error_message, coalesce(schema_migration_id, '')
     FROM legacy.backup_history`,
  ]);
}
