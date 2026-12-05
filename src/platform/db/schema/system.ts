// 責務: 監査列と、採番・同時編集・バックアップの表（設計 §3.5・§4.6）
import { sql } from "drizzle-orm";
import {
  check,
  foreignKey,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";

import { backupStatus, numberScope, presenceTarget } from "./enums";

/** 監査の 4 列。updated_at と *_by はトリガー set_audit() が入れる（§3.5） */
export const auditColumns = () => ({
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  createdBy: uuid("created_by"),
  updatedBy: uuid("updated_by"),
});

/** 1 列の FK。名前は <表>_<列>_fkey（§3.2）。マスタ・取引は restrict、伝票の子は cascade（§3.6） */
export const fk = (table: string, col: AnyPgColumn, ref: AnyPgColumn, onDelete: "restrict" | "cascade" = "restrict") =>
  foreignKey({ name: `${table}_${col.name}_fkey`, columns: [col], foreignColumns: [ref] }).onDelete(onDelete);

export const numberSequences = pgTable(
  "number_sequences",
  {
    scope: numberScope("scope").notNull(),
    period: text("period").notNull(),
    lastValue: integer("last_value").notNull(),
  },
  (t) => [
    primaryKey({ name: "number_sequences_pkey", columns: [t.scope, t.period] }),
    check("number_sequences_period_check", sql`${t.period} ~ '^[0-9]{6}$'`),
  ],
);

export const editPresences = pgTable(
  "edit_presences",
  {
    targetType: presenceTarget("target_type").notNull(),
    targetId: uuid("target_id").notNull(),
    userId: uuid("user_id").notNull(),
    lastHeartbeatAt: timestamp("last_heartbeat_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ name: "edit_presences_pkey", columns: [t.targetType, t.targetId, t.userId] }),
    index("edit_presences_last_heartbeat_at_idx").on(t.lastHeartbeatAt),
  ],
);

export const backupHistory = pgTable(
  "backup_history",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    status: backupStatus("status").notNull(),
    fileName: text("file_name"),
    errorMessage: text("error_message"),
    schemaVersion: text("schema_version").notNull(),
    createdBy: uuid("created_by"),
  },
  (t) => [index("backup_history_started_at_idx").on(t.startedAt)],
);
