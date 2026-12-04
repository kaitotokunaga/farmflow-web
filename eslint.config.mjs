// 責務: ESLint の設定（Next.js の推奨＋層の境界。AGENTS.md「層と置き場所」）
import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

/** 層ごとに import を禁じる。message に直し方を書く。rules は同じ block に足す規則（no-restricted-imports は上書きされるので別 block にしない） */
const layer = (files, group, message, rules = {}) => ({
  files,
  rules: { "no-restricted-imports": ["error", { patterns: [{ group, message }] }], ...rules },
});

// domain の純粋さ（D1）。今日は today、ID は newId を引数で受ける
const D1 = "domain は純粋関数のみ（D1）。";
const domainPurity = {
  "no-restricted-properties": [
    "error",
    { object: "Date", property: "now", message: D1 + "今日は today を引数で受ける" },
    { object: "Math", property: "random", message: D1 + "乱数を使わない。ID は newId を引数で受ける" },
  ],
  "no-restricted-globals": ["error", { name: "crypto", message: D1 + "ID は newId を引数で受ける" }],
  "no-restricted-syntax": [
    "error",
    {
      selector: "NewExpression[callee.name='Date'][arguments.length=0]",
      message: D1 + "引数なしの new Date() は今日を取る。today を引数で受ける",
    },
  ],
};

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
      "node:*",
      "crypto",
    ],
    "domain は純粋関数のみ（D1・D2）。必要な値は引数で受ける",
    domainPurity,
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
