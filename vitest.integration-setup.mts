// 責務: 結合テストの前に、使い捨ての DB（farm_flow_web_test）を作り直す。DROP → CREATE → legacy-schema.sql → drizzle/ の migrate → seed
import { existsSync, readFileSync } from "node:fs";

import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";

import * as schema from "./src/platform/db/schema/index.ts";

const DB = "farm_flow_web_test";

export default async function setup() {
  const base = process.env.TEST_DATABASE_URL;
  if (!base) {
    throw new Error(
      "TEST_DATABASE_URL が無い：../FarmFlow/docker/up.ps1 で起動し、postgres://postgres:<パスワード>@127.0.0.1:5433/postgres を設定する",
    );
  }
  const url = new URL(base);
  if (!["127.0.0.1", "localhost"].includes(url.hostname)) {
    throw new Error("TEST_DATABASE_URL が手元の DB でない：DROP しない");
  }
  const adminUrl = new URL(base);
  adminUrl.pathname = "/postgres";
  url.pathname = `/${DB}`;

  // 管理用に postgres DB へつないで作り直す
  const admin = postgres(adminUrl.toString(), { max: 1 });
  try {
    await admin.unsafe(`DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`);
    await admin.unsafe(`CREATE DATABASE ${DB}`);
  } finally {
    await admin.end();
  }

  // legacy-schema.sql は search_path を空にするので、流すだけの接続を使い捨てる
  const legacy = postgres(url.toString(), { max: 1 });
  try {
    await legacy.unsafe(readFileSync("src/migration/legacy-schema.sql", "utf8"));
  } finally {
    await legacy.end();
  }

  const sql = postgres(url.toString(), { max: 1 });
  try {
    // drizzle/ がまだ無い間（Task 3 まで）は飛ばす
    if (existsSync("drizzle/meta/_journal.json")) {
      await migrate(drizzle(sql), { migrationsFolder: "drizzle" });
    }
  } finally {
    await sql.end();
  }

  // 種まきは migrate とは別の接続で流す（seed.ts は相対 import だけなので、ここから直接読める）
  const { seed } = await import("./src/platform/db/seed.ts");
  const seedClient = postgres(url.toString(), { max: 1 });
  try {
    await drizzle(seedClient, { schema }).transaction((tx) => seed(tx));
  } finally {
    await seedClient.end();
  }
}
