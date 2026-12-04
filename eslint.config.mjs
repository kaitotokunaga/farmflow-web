// 責務: ESLint の設定（Next.js の推奨＋層の境界。AGENTS.md「層と置き場所」）
import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

/** 層ごとに import を禁じる。message に直し方を書く */
const layer = (files, group, message) => ({
  files,
  rules: { "no-restricted-imports": ["error", { patterns: [{ group, message }] }] },
});

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  layer(
    ["src/domain/**"],
    [
      "@/server",
      "@/server/**",
      "@/db",
      "@/db/**",
      "@/app",
      "@/app/**",
      "next",
      "next/**",
      "drizzle-orm",
      "drizzle-orm/**",
      "postgres",
      "@supabase/**",
    ],
    "domain は純粋関数のみ（D1・D2）。必要な値は引数で受ける",
  ),
  layer(
    ["src/server/**"],
    ["@/app", "@/app/**", "next", "next/**", "@supabase/**"],
    "server は Next.js と画面に依存しない（S3）。セッションは呼び出し側から引数で受ける",
  ),
  layer(
    ["src/db/**"],
    ["@/server", "@/server/**", "@/app", "@/app/**", "@/domain", "@/domain/**"],
    "db は他の層に依存しない",
  ),
  layer(
    ["src/app/**", "src/components/**", "src/lib/**"],
    ["@/db", "@/db/**", "drizzle-orm", "drizzle-orm/**", "postgres"],
    "画面から DB を直接触らない（A2）。src/server の関数を呼ぶ",
  ),
  globalIgnores([
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    "cloudflare-env.d.ts",
    // drizzle-kit pull の生成物
    "src/db/schema.ts",
    "src/db/relations.ts",
    // Cloudflare（OpenNext / wrangler）のビルド出力
    ".open-next/**",
    ".wrangler/**",
    // nextgen のひな形（手で直さない）
    ".claude/hooks/**",
    "scripts/verify.mjs",
    ".superpowers/**",
  ]),
]);

export default eslintConfig;
