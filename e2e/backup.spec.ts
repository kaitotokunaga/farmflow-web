// 責務: バックアップのダンプが workerd + Hyperdrive で最後まで流れること、画面から保存して履歴に「成功」が出ること（画面を通さない受け取りは確認待ちの失敗）、未ログインでファイルを返さないこと（設計 §7・2026-12-22 の設計）
import { readFile } from "node:fs/promises";

import { expect, request, test } from "@playwright/test";

import { logIn, requireE2eUser } from "./log-in";

test.beforeAll(requireE2eUser);

test("ログインして POST すると、ダンプが最後まで流れて JSON として読め、画面を通さないので履歴は確認待ちの失敗", async ({
  page,
}) => {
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
  expect(res.headers()["x-backup-id"]).toMatch(/^[0-9a-f-]{36}$/);

  // 保存の知らせ（Action）が無いので、開発用 DB の履歴に失敗のまま残る（設計 2026-12-22「読み直しで決めたこと」）
  await page.goto("/settings/backup");
  const first = page.getByRole("list", { name: "バックアップ履歴" }).getByRole("listitem").first();
  await expect(first).toContainText("失敗");
  await expect(first).toContainText("受け取りを確認できませんでした。");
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

test("応答に履歴の id が無ければ、ファイルは保存し「保存しましたが、履歴に記録できませんでした。」が出る", async ({
  page,
}) => {
  await logIn(page);
  await page.getByRole("link", { name: "バックアップ" }).click();
  await expect(page).toHaveURL(/\/settings\/backup$/);
  await page.route("**/settings/backup/download", async (route) => {
    const res = await route.fetch();
    const headers = { ...res.headers() };
    delete headers["x-backup-id"];
    await route.fulfill({ response: res, headers });
  });

  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "バックアップを保存" }).click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/^farmflow-\d{8}-\d{6}\.dump$/);
  await expect(page.getByText("保存しましたが、履歴に記録できませんでした。")).toBeVisible();
  const first = page.getByRole("list", { name: "バックアップ履歴" }).getByRole("listitem").first();
  await expect(first).toContainText("受け取りを確認できませんでした。");
});

// 画面の側だけを確かめる（サーバーの失敗は結合テスト）。応答を page.route ですり替える
const brokenResponses = [
  {
    title: "途中で切れた JSON",
    status: 200,
    contentType: "application/json; charset=utf-8",
    body: '{"formatVersion":2,"tables":{"units":[',
  },
  { title: "500", status: 500, contentType: "text/plain", body: "error" },
  { title: "JSON でない Content-Type", status: 200, contentType: "text/html", body: "<html></html>" },
];

for (const r of brokenResponses) {
  test(`応答が${r.title}なら、保存せず「失敗しました。」が出て覆いが外れる`, async ({ page }) => {
    await logIn(page);
    await page.getByRole("link", { name: "バックアップ" }).click();
    await expect(page).toHaveURL(/\/settings\/backup$/);
    await page.route("**/settings/backup/download", (route) =>
      route.fulfill({
        status: r.status,
        contentType: r.contentType,
        headers: { "content-disposition": 'attachment; filename="farmflow-20261219-000000.dump"' },
        body: r.body,
      }),
    );
    let downloaded = false;
    page.on("download", () => (downloaded = true));

    await page.getByRole("button", { name: "バックアップを保存" }).click();
    await expect(page.getByText("失敗しました。")).toBeVisible();
    await expect(page.getByRole("status", { name: "バックアップしています…" })).toBeHidden();
    await expect(page.getByRole("button", { name: "バックアップを保存" })).toBeEnabled();
    expect(downloaded).toBe(false);
  });
}

test("ログインしていない POST は /login へ送られ、ファイルを返さない", async ({ baseURL }) => {
  const anonymous = await request.newContext({ baseURL, maxRedirects: 0 });
  const res = await anonymous.post("/settings/backup/download");
  expect(res.status()).toBe(307);
  expect(res.headers()["location"]).toMatch(/\/login$/);
  await anonymous.dispose();
});
