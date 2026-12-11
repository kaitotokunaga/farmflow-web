// 責務: drizzle-kit の設定。スキーマは Web 版が持ち、マイグレーションは generate で drizzle/ に作る（ADR 009）
// DATABASE_URL は手元の Postgres（ポート 5433）。本番への migrate は依頼者が流す
import { defineConfig } from "drizzle-kit";

// DATABASE_URL を .env.local から読む（db:seed・E2E と同じ。無ければ何もしない。先に入っている値は上書きしない）
try {
  process.loadEnvFile(".env.local");
} catch {}

export default defineConfig({
  dialect: "postgresql",
  schema: "./src/platform/db/schema/index.ts",
  out: "./drizzle",
  dbCredentials: { url: process.env.DATABASE_URL ?? "" },
  schemaFilter: ["public"],
});
