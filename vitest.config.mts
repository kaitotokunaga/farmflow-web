// 責務: Vitest の設定。unit（純粋なテスト）と integration（実 Postgres の結合テスト）を projects で分ける
import { fileURLToPath } from "node:url";

import { defineConfig } from "vitest/config";

// TEST_DATABASE_URL を .env.local から読む（無ければ何もしない）
try {
  process.loadEnvFile(".env.local");
} catch {}

const src = fileURLToPath(new URL("./src", import.meta.url));
// server-only は node で import すると例外になるので空モジュールに差し替える
const alias = { "server-only": `${src}/testing/empty-module.ts`, "@": src };

export default defineConfig({
  test: {
    passWithNoTests: true,
    projects: [
      {
        resolve: { alias },
        test: {
          name: "unit",
          environment: "node",
          include: ["src/**/*.test.ts"],
          exclude: ["src/**/*.int.test.ts"],
          sequence: { groupOrder: 0 },
        },
      },
      {
        resolve: { alias },
        test: {
          name: "integration",
          environment: "node",
          include: ["src/**/*.int.test.ts"],
          fileParallelism: false,
          // unit が終わってから流す。同時実行の結合（*.concurrency.int.test.ts・number-sequence）が他のテストと CPU を取り合わない（F-062）
          sequence: { groupOrder: 1 },
          globalSetup: ["./vitest.integration-setup.mts"],
        },
      },
    ],
  },
});
