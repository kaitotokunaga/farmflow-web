// 責務: 出荷時の種まきを DATABASE_URL の DB に流す（pnpm db:seed）。手元の DB（127.0.0.1／localhost）以外は --allow-remote が無いと止める
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";

import * as schema from "../src/platform/db/schema";
import { seed } from "../src/platform/db/seed";

try {
  process.loadEnvFile(".env.local");
} catch {}

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL が無い");
if (!["127.0.0.1", "localhost"].includes(new URL(url).hostname) && !process.argv.includes("--allow-remote")) {
  throw new Error("DATABASE_URL が手元の DB でない：流すなら --allow-remote を付ける");
}

const client = postgres(url, { max: 1 });
try {
  await drizzle(client, { schema }).transaction((tx) => seed(tx));
  console.log("種まきを流した");
} finally {
  await client.end();
}
