// 責務: バックアップのダンプが workerd + Hyperdrive で最後まで流れること、未ログインでファイルを返さないこと（設計 §7）
import { expect, request, test } from "@playwright/test";

import { logIn, requireE2eUser } from "./log-in";

test.beforeAll(requireE2eUser);

test("ログインして POST すると、ダンプが最後まで流れて JSON として読める", async ({ page }) => {
  await logIn(page);
  await expect(page).toHaveURL(/\/$/);

  const res = await page.request.post("/settings/backup/download");
  expect(res.status()).toBe(200);
  expect(res.headers()["content-disposition"]).toMatch(/^attachment; filename="farmflow-\d{8}-\d{6}\.dump"$/);
  const dump = JSON.parse(await res.text()) as { formatVersion: number; tables: Record<string, unknown[]> };
  expect(dump.formatVersion).toBe(2);
  expect(Array.isArray(dump.tables.units)).toBe(true);
  expect(dump.tables.units.length).toBeGreaterThan(0);
  expect(dump.tables).toHaveProperty("backup_history");
});

test("ログインしていない POST は /login へ送られ、ファイルを返さない", async ({ baseURL }) => {
  const anonymous = await request.newContext({ baseURL, maxRedirects: 0 });
  const res = await anonymous.post("/settings/backup/download");
  expect(res.status()).toBe(307);
  expect(res.headers()["location"]).toMatch(/\/login$/);
  await anonymous.dispose();
});
