// 責務: DB の接続（Drizzle + postgres.js。本番・preview は Hyperdrive 経由。B3・B4）
import { getCloudflareContext } from "@opennextjs/cloudflare";
import type { ExtractTablesWithRelations } from "drizzle-orm";
import type { PgDatabase } from "drizzle-orm/pg-core";
import { drizzle, type PostgresJsQueryResultHKT } from "drizzle-orm/postgres-js";
import postgres from "postgres";

import * as relations from "./relations";
import * as tables from "./schema";

const schema = { ...tables, ...relations };
type Schema = typeof schema;

/** DB とトランザクションのどちらも受けられる型（ユースケースの中でトランザクションを渡せるように） */
export type Db = PgDatabase<PostgresJsQueryResultHKT, Schema, ExtractTablesWithRelations<Schema>>;

/** 戻り値は $client（postgres.js の接続）を持つ。テストでは終わりに $client.end() で閉じる。getDb() の接続はリクエストの終わりで Workers が片付けるので閉じない */
export function createDb(connectionString: string) {
  // prepare: false だと Hyperdrive でハングし得る（Cloudflare の postgres.js 手順）
  return drizzle(postgres(connectionString, { max: 5, prepare: true }), { schema });
}

/** リクエストごとに作る（Workers ではリクエストをまたいで接続を持てない） */
export function getDb(): Db {
  return createDb(getCloudflareContext().env.HYPERDRIVE.connectionString);
}
