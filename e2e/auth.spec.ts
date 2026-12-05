// 責務: ログイン・ログアウト・未ログインの追い返し（設計書 §5.4）
import { expect, test } from "@playwright/test";

import { e2eEmail, e2ePassword, logIn, requireE2eUser } from "./log-in";

test.beforeAll(requireE2eUser);

test("未ログインで / を開くと /login に送られる", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveURL(/\/login$/);
});

test("間違ったパスワードで「メールアドレスかパスワードが違います」が出る", async ({ page }) => {
  await logIn(page, `${e2ePassword}-wrong`);
  // Next.js が置く route announcer も role="alert" なので、文言で絞る
  await expect(page.getByRole("alert").filter({ hasText: "メールアドレスかパスワードが違います" })).toBeVisible();
  await expect(page).toHaveURL(/\/login$/);
});

test("正しくログインすると / が開き、リロードしてもログインのまま", async ({ page }) => {
  await logIn(page);
  await expect(page.getByRole("button", { name: e2eEmail })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("button", { name: e2eEmail })).toBeVisible();
});

test("ログアウトすると /login に戻り、/ を開くと /login に送られる", async ({ page }) => {
  await logIn(page);
  // ログアウトはサイドバーの下の利用者メニューの中
  await page.getByRole("button", { name: e2eEmail }).click();
  await page.getByRole("menuitem", { name: "ログアウト" }).click();
  await expect(page).toHaveURL(/\/login$/);
  await page.goto("/");
  await expect(page).toHaveURL(/\/login$/);
});
