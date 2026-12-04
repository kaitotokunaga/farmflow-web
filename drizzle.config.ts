// 責務: drizzle-kit pull の設定。スキーマの正は WinUI 版の EF（併用期間中）。マイグレーションは作らない・流さない（B1・B2）
// DATABASE_URL は手元の Postgres（WinUI 版 ../FarmFlow/docker/up.ps1、ポート 5433）。共有 Supabase には向けない
import { defineConfig } from "drizzle-kit";

export default defineConfig({
  dialect: "postgresql",
  out: "./src/db",
  dbCredentials: { url: process.env.DATABASE_URL ?? "" },
  schemaFilter: ["public"],
  // WinUI 専用の運用物は除く（ADR 001 / F-006、設計書 §7）
  tablesFilter: ["*", "!__EFMigrationsHistory", "!app_environment", "!debug_fixture_*"],
  introspect: { casing: "camel" },
});
