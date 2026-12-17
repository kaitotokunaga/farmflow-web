// 責務: ホーム（やること）の主要フロー（販売 1 件 → 「請求の締め待ち」の行 → 押すと締め待ちにその得意先、スマホの幅でも見えて押せる、開く時間の記録）
// 開発用 DB にはほかの spec のデータもあるので、件数の値ではなく行の存在と遷移で確かめる
import { expect, test, type Page } from "@playwright/test";

import { logIn, requireE2eUser } from "./log-in";
import { createSales, seed } from "./settlement-helpers";

test.beforeAll(requireE2eUser);

const todoRow = (page: Page, title: string) =>
  page.getByRole("list", { name: "やること" }).getByRole("link").filter({ hasText: title });
const pendingRow = (page: Page, partner: string) =>
  // 幅の広い画面は「{取引先} … を選ぶ」、スマホの幅はカードの「{取引先}」
  page.getByRole("checkbox", { name: new RegExp(`^${partner}`) }).first();
const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`) });

test("販売 1 件 → ホームに「請求の締め待ち」→ 押すと締め待ちにその得意先 → スマホの幅でも見えて押せる", async ({
  page,
}) => {
  test.setTimeout(300_000);
  await logIn(page);
  const s = await seed(page);
  await createSales(page, s);

  const started = Date.now();
  await page.goto("/");
  const row = todoRow(page, "請求の締め待ち");
  await expect(row).toBeVisible({ timeout: 30_000 });
  console.log(`ホームを開く時間: ${Date.now() - started} ms`);
  await expect(page.getByRole("heading", { name: "やること" })).toBeVisible();
  await expect(row).toContainText(/\d+ 件/);
  await shot(page, "home");

  await row.click();
  await expect(page).toHaveURL(/\/closing\?side=receivable&from=2000-01-01&to=\d{4}-\d{2}-\d{2}$/);
  await expect(pendingRow(page, s.customer)).toBeVisible();

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(row).toBeVisible({ timeout: 30_000 });
  // 1 列で横にはみ出さない
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(
    true,
  );
  await shot(page, "home-390");
  await row.click();
  await expect(page).toHaveURL(/\/closing\?side=receivable/);
  await expect(pendingRow(page, s.customer)).toBeVisible();
});
