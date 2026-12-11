// 責務: E2E の設定。Workers 上の挙動（proxy.ts など）を見るため、本番ビルドの preview（workerd）に向ける
import { defineConfig, devices } from "@playwright/test";

// E2E_EMAIL などと、preview（webServer）が使う Hyperdrive の手元の接続先を .env.local から読む（無ければ何もしない）
try {
  process.loadEnvFile(".env.local");
} catch {}

export default defineConfig({
  testDir: "e2e",
  globalTeardown: "./e2e/global-teardown.ts",
  globalTimeout: 10 * 60_000,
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
