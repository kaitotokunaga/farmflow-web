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
        },
      },
      {
        resolve: { alias },
        test: {
          name: "integration",
          environment: "node",
          include: ["src/**/*.int.test.ts"],
          fileParallelism: false,
          globalSetup: ["./vitest.integration-setup.mts"],
        },
      },
    ],
  },
});
