// 責務: 楽観ロック（version の +1）と、版の表への追記（設計 §3.8・§3.9）
import "server-only";

import { and, eq, sql } from "drizzle-orm";
import type { PgColumn, PgTable } from "drizzle-orm/pg-core";

import type { Db } from "@/platform/db/client";
import {
  purchaseDocumentVersions,
  salesDocumentVersions,
  settlementUnitVersions,
  type versionChange,
} from "@/platform/db/schema";
import { conflict } from "@/platform/errors";

/** 同時の操作の競合として扱う一意の制約名（handleAction が conflict に変える）。版の (親, version) は念のための網、相殺と繰越の部分一意は同時の登録の負け側 */
export const CONFLICT_UNIQUE_CONSTRAINTS = [
  "purchase_document_versions_document_id_version_key",
  "sales_document_versions_document_id_version_key",
  "settlement_unit_versions_unit_id_version_key",
  "offsets_live_pair_key",
  "carryovers_live_from_key",
] as const;

export type VersionChange = (typeof versionChange.enumValues)[number];
export type VersionedTable = PgTable & { id: PgColumn; version: PgColumn };

/** version が expected のときだけ +1 して新しい値を返す。合わなければ conflict */
export async function bumpVersion(tx: Db, table: VersionedTable, id: string, expected: number): Promise<number> {
  const rows = await tx
    .update(table)
    .set({ version: sql`${table.version} + 1` })
    .where(and(eq(table.id, id), eq(table.version, expected)))
    .returning({ version: table.version });
  if (rows.length === 0) throw conflict();
  return rows[0].version as number;
}

/** 版の表へ 1 行足す。同じ (親, version) は一意違反。migrated は清算単位の版だけが持つ */
export async function appendVersion(
  tx: Db,
  kind: "purchase" | "sales" | "settlementUnit",
  parentId: string,
  version: number,
  change: VersionChange,
  snapshot: unknown,
  opts?: { migrated?: boolean },
): Promise<void> {
  if (kind === "purchase") {
    await tx.insert(purchaseDocumentVersions).values({ documentId: parentId, version, change, snapshot });
  } else if (kind === "sales") {
    await tx.insert(salesDocumentVersions).values({ documentId: parentId, version, change, snapshot });
  } else {
    await tx
      .insert(settlementUnitVersions)
      .values({ unitId: parentId, version, change, snapshot, migrated: opts?.migrated ?? false });
  }
}
