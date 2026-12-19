// 責務: バックアップのダンプが workerd + Hyperdrive で最後まで流れること、画面から保存して履歴に出ること、未ログインでファイルを返さないこと（設計 §7）
import { readFile } from "node:fs/promises";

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

test("メニューから開いて保存すると、ダンプがダウンロードされ履歴の先頭に「成功」が出る", async ({ page }) => {
  await logIn(page);
  await page.getByRole("link", { name: "バックアップ" }).click();
  await expect(page).toHaveURL(/\/settings\/backup$/);

  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "バックアップを保存" }).click(),
  ]);
  const fileName = download.suggestedFilename();
  expect(fileName).toMatch(/^farmflow-\d{8}-\d{6}\.dump$/);
  const dump = JSON.parse(await readFile(await download.path(), "utf8")) as {
    formatVersion: number;
    tables: Record<string, unknown>;
  };
  expect(dump.formatVersion).toBe(2);
  expect(Array.isArray(dump.tables.partners)).toBe(true);

  await expect(page.getByText("保存しました。")).toBeVisible();
  // E2E は開発用 DB に履歴を残すので、今回のファイル名の行を先頭で探す
  const first = page.getByRole("list", { name: "バックアップ履歴" }).getByRole("listitem").first();
  await expect(first).toContainText("成功");
  await expect(first).toContainText(`出力先 ${fileName}`);
});

test("ログインしていない POST は /login へ送られ、ファイルを返さない", async ({ baseURL }) => {
  const anonymous = await request.newContext({ baseURL, maxRedirects: 0 });
  const res = await anonymous.post("/settings/backup/download");
  expect(res.status()).toBe(307);
  expect(res.headers()["location"]).toMatch(/\/login$/);
  await anonymous.dispose();
});
