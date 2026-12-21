// 責務: E2E の設定。Workers 上の挙動（proxy.ts など）を見るため、本番ビルドの preview（workerd）に向ける
import { defineConfig, devices } from "@playwright/test";

// E2E_EMAIL などと、preview（webServer）が使う Hyperdrive の手元の接続先を .env.local から読む（無ければ何もしない）
try {
  process.loadEnvFile(".env.local");
} catch {}

export default defineConfig({
  testDir: "e2e",
  globalTeardown: "./e2e/global-teardown.ts",
  // 全部を 1 回で流し切る（74 本 × 1 本 約 12 秒 ≈ 15 分の 2 倍。F-062）
  globalTimeout: 30 * 60_000,
  // 全体で流すと 30 秒（既定）を超える 1 本があった（tax-categories。F-062）
  timeout: 60_000,
  // workerd の preview は並列で流すと画面の移りが 5 秒（既定）を超えることがある
  expect: { timeout: 15_000 },
  use: { baseURL: "http://localhost:8787", trace: "on-first-retry" },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    command: "pnpm preview",
    url: "http://localhost:8787",
    timeout: 300_000,
    reuseExistingServer: true,
    // worker のログ（console）を E2E の出力に出す
    stdout: "pipe",
  },
});
